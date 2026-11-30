"""Recurring bills and income: their occurrences, reminders in To-do, and paying them.

Occurrences are kept ~13 months ahead (`sync_ledger`, run when the list is opened and once a day when
the to-do list loads). Each upcoming bill gets a to-do reminder (through `app.apps.tasks.public`)
`lead_days` before it's due. Paying an occurrence records a transaction; ticking its reminder off in
To-do pays it too (event "task.completed"), and reopening the reminder undoes the payment.
"""

from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Response, status
from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.apps.budget.money import Money, to_money
from app.apps.budget.router import ACCOUNTS, CATEGORIES, LEDGERS, TRANSACTIONS, check_person, read_ledger
from app.apps.budget.schedule import Frequency, due_dates
from app.apps.budget.schemas import LEDGER_COLUMNS, Ledger
from app.apps.tasks.public import LinkedTask, delete_linked_tasks, set_linked_task_done, upsert_linked_tasks
from app.core.supabase import Supabase, SupabaseDep, one_or_404, parallel
from app.ecosystem.events import subscribe

router = APIRouter(prefix="/budget", tags=["budget"])

RECURRING = "budget_recurring"
OCCURRENCES = "budget_recurring_occurrences"
SOURCE = "budget"
#: How far ahead occurrences exist (for planning) and how far ahead reminders are made.
AHEAD_DAYS = 400
TASK_DAYS = 45

RECURRING_COLUMNS = (
    "id,ledger_id,name,amount,account_id,category_id,payee,frequency,every,starts_on,ends_on,create_task,"
    "lead_days,assignee_id,active,loan_id"
)
OCCURRENCE_COLUMNS = "id,ledger_id,recurring_id,due_date,amount,status,transaction_id,task_id,paid_at"
OCCURRENCE_WITH_RECURRING = f"{OCCURRENCE_COLUMNS},recurring:budget_recurring({RECURRING_COLUMNS})"

OccurrenceStatus = Literal["planned", "paid", "skipped"]


class RecurringIn(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    #: Negative = a bill, positive = income.
    amount: Money
    account_id: UUID
    category_id: UUID | None = None
    payee: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""
    frequency: Frequency = "monthly"
    every: Annotated[int, Field(ge=1, le=24)] = 1
    starts_on: date
    ends_on: date | None = None
    #: Default: a reminder for bills, none for income.
    create_task: bool | None = None
    lead_days: Annotated[int, Field(ge=0, le=60)] = 3
    assignee_id: UUID | None = None
    active: bool = True

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if self.amount == 0:
            raise ValueError("The amount can't be zero")
        if self.ends_on and self.ends_on < self.starts_on:
            raise ValueError("It can't end before it starts")
        if self.create_task is None:
            self.create_task = self.amount < 0
        return self


class Recurring(BaseModel):
    id: UUID
    ledger_id: UUID
    name: str
    amount: Money
    account_id: UUID
    category_id: UUID | None
    payee: str
    frequency: Frequency
    every: int
    starts_on: date
    ends_on: date | None
    create_task: bool
    lead_days: int
    assignee_id: UUID | None
    active: bool
    #: Installments of this loan (changed under Loans, not here).
    loan_id: UUID | None = None
    #: The next occurrence still to pay (or receive), if any.
    next_due: date | None = None
    #: Unpaid occurrences already due.
    overdue: int = 0


class Occurrence(BaseModel):
    id: UUID
    ledger_id: UUID
    recurring_id: UUID
    due_date: date
    amount: Money
    status: OccurrenceStatus
    transaction_id: UUID | None
    task_id: UUID | None
    paid_at: datetime | None
    name: str
    account_id: UUID
    category_id: UUID | None


Day = date  # the field below is called "date"


class PayIn(BaseModel):
    #: When it was paid (default: today).
    date: Day | None = None
    #: What was actually paid, if it differs (same sign as the occurrence).
    amount: Money | None = None


def occurrence(row: dict[str, Any]) -> Occurrence:
    rec = row["recurring"]
    return Occurrence(
        **{k: row[k] for k in OCCURRENCE_COLUMNS.split(",")},
        name=rec["name"],
        account_id=rec["account_id"],
        category_id=rec["category_id"],
    )


def money_text(amount: Any, currency: str) -> str:
    """2500 → "2 500,00 PLN" (for reminder titles)."""
    whole, cents = f"{abs(to_money(amount)):.2f}".split(".")
    return f"{int(whole):,}".replace(",", " ") + f",{cents} {currency}"


def reminder(rec: dict[str, Any], due: date, amount: Any, ledger: Ledger) -> LinkedTask:
    bill = to_money(amount) < 0
    return LinkedTask(
        title=f"{'Pay' if bill else 'Check'} {rec['name']} · {money_text(amount, ledger.currency)}",
        planned_date=due - timedelta(days=rec["lead_days"]),
        deadline=due,
        notes=f"From Budget ({ledger.name}): {'due' if bill else 'expected'} on {due.isoformat()}.",
        priority="high" if bill else "normal",
        household_id=ledger.household_id,
        assignee_id=rec.get("assignee_id"),
    )


# --- keeping occurrences and reminders up to date -------------------------------------------------


def sync_ledger(db: Supabase, ledger: Ledger, today: date) -> None:
    """Adds missing occurrences up to AHEAD_DAYS and reminders for unpaid ones due within TASK_DAYS.
    Writes only when something is missing."""
    horizon = today + timedelta(days=AHEAD_DAYS)
    recurring, existing = parallel(
        lambda: db.rest("GET", RECURRING, params={"ledger_id": f"eq.{ledger.id}", "active": "eq.true", "select": f"{RECURRING_COLUMNS},schedule"}),
        lambda: db.rest(
            "GET",
            OCCURRENCES,
            params={"ledger_id": f"eq.{ledger.id}", "due_date": f"gte.{today - timedelta(days=TASK_DAYS)}", "select": OCCURRENCE_COLUMNS},
        ),
    )
    by_id = {r["id"]: r for r in recurring}
    have = {(o["recurring_id"], o["due_date"]) for o in existing}
    missing = [
        {"ledger_id": str(ledger.id), "recurring_id": r["id"], "due_date": d.isoformat(),
         "amount": str((r.get("schedule") or {}).get(d.isoformat(), r["amount"]))}
        for r in recurring
        for d in due_dates(r["frequency"], r["every"], date.fromisoformat(r["starts_on"]),
                           date.fromisoformat(r["ends_on"]) if r["ends_on"] else None, today, horizon)
        if (r["id"], d.isoformat()) not in have
    ]
    if missing:
        existing += db.rest(
            "POST",
            OCCURRENCES,
            params={"on_conflict": "recurring_id,due_date", "select": OCCURRENCE_COLUMNS},
            json=missing,
            prefer="return=representation,resolution=ignore-duplicates",
        )
    soon = today + timedelta(days=TASK_DAYS)
    need_task = [
        o
        for o in existing
        if o["status"] == "planned" and o["task_id"] is None and o["recurring_id"] in by_id
        and by_id[o["recurring_id"]]["create_task"] and o["due_date"] <= soon.isoformat()
    ]
    if need_task:
        task_ids = upsert_linked_tasks(
            db,
            SOURCE,
            {
                o["id"]: reminder(by_id[o["recurring_id"]], date.fromisoformat(o["due_date"]), o["amount"], ledger)
                for o in need_task
            },
        )
        db.rest(
            "POST",
            OCCURRENCES,
            params={"on_conflict": "id"},
            json=[{**{k: o[k] for k in ("id", "ledger_id", "recurring_id", "due_date", "amount", "status")}, "task_id": task_ids[o["id"]]}
                  for o in need_task if o["id"] in task_ids],
            prefer="return=minimal,resolution=merge-duplicates",
        )


def drop_future(db: Supabase, recurring_id: UUID | str, today: date) -> None:
    """Removes the unpaid occurrences from today on, with their open reminders."""
    future = db.rest(
        "GET",
        OCCURRENCES,
        params={"recurring_id": f"eq.{recurring_id}", "status": "eq.planned", "due_date": f"gte.{today}", "select": "id"},
    )
    ids = [o["id"] for o in future]
    if ids:
        delete_linked_tasks(db, SOURCE, ids)
        db.rest("DELETE", OCCURRENCES, params={"id": f"in.({','.join(ids)})"}, prefer="return=minimal")


# --- paying ---------------------------------------------------------------------------------------


def read_occurrence(db: Supabase, occurrence_id: UUID | str) -> dict[str, Any]:
    rows = db.rest("GET", OCCURRENCES, params={"id": f"eq.{occurrence_id}", "select": OCCURRENCE_WITH_RECURRING})
    return one_or_404(rows, "Occurrence")


def pay(db: Supabase, occ: dict[str, Any], day: date, amount: Any = None) -> dict[str, Any]:
    """Records the payment as an actual transaction and marks the occurrence paid."""
    rec = occ["recurring"]
    paid = str(amount if amount is not None else occ["amount"])
    created = db.rest(
        "POST",
        TRANSACTIONS,
        params={"select": "id"},
        json={
            "ledger_id": occ["ledger_id"], "account_id": rec["account_id"], "date": day.isoformat(), "amount": paid,
            "description": rec["name"], "payee": rec["payee"], "category_id": rec["category_id"], "status": "actual",
        },
    )[0]
    return db.rest(
        "PATCH",
        OCCURRENCES,
        params={"id": f"eq.{occ['id']}", "select": OCCURRENCE_WITH_RECURRING},
        json={"status": "paid", "transaction_id": created["id"], "paid_at": datetime.now(UTC).isoformat()},
    )[0]


def unpay(db: Supabase, occ: dict[str, Any]) -> dict[str, Any]:
    """Back to planned; the transaction made when paying is removed."""
    if occ["transaction_id"]:
        db.rest("DELETE", TRANSACTIONS, params={"id": f"eq.{occ['transaction_id']}"}, prefer="return=minimal")
    return db.rest(
        "PATCH",
        OCCURRENCES,
        params={"id": f"eq.{occ['id']}", "select": OCCURRENCE_WITH_RECURRING},
        json={"status": "planned", "transaction_id": None, "paid_at": None},
    )[0]


# --- reacting to To-do ----------------------------------------------------------------------------

_synced: dict[str, date] = {}


def on_task_completed(db: Supabase, task: dict[str, Any], **_: Any) -> None:
    if task.get("source_app") != SOURCE:
        return
    occ = db.rest("GET", OCCURRENCES, params={"id": f"eq.{task['source_ref']}", "select": OCCURRENCE_WITH_RECURRING})
    if occ and occ[0]["status"] == "planned":
        done = task.get("completed_at") or datetime.now(UTC).isoformat()
        pay(db, occ[0], date.fromisoformat(str(done)[:10]))


def on_task_reopened(db: Supabase, task: dict[str, Any], **_: Any) -> None:
    if task.get("source_app") != SOURCE:
        return
    occ = db.rest("GET", OCCURRENCES, params={"id": f"eq.{task['source_ref']}", "select": OCCURRENCE_WITH_RECURRING})
    if occ and occ[0]["status"] == "paid":
        unpay(db, occ[0])


def on_feed_sync(db: Supabase, today: date, **_: Any) -> None:
    """At most once a day per user: top up reminders of all their budgets."""
    if _synced.get(db.user_id) == today:
        return
    _synced[db.user_id] = today
    for row in db.rest("GET", LEDGERS, params={"select": LEDGER_COLUMNS}):
        sync_ledger(db, Ledger(**row), today)


def register() -> None:
    subscribe("task.completed", on_task_completed)
    subscribe("task.reopened", on_task_reopened)
    subscribe("todo.feed_sync", on_feed_sync)


# --- endpoints ------------------------------------------------------------------------------------

TodayParam = Annotated[date | None, Query(description="The user's local date")]


def check_recurring(db: Supabase, ledger: Ledger, body: RecurringIn) -> None:
    category_ids = [str(body.category_id)] if body.category_id else []
    account, categories = parallel(
        lambda: db.rest("GET", ACCOUNTS, params={"id": f"eq.{body.account_id}", "ledger_id": f"eq.{ledger.id}", "select": "id"}),
        lambda: db.rest("GET", CATEGORIES, params={"id": f"eq.{category_ids[0]}", "ledger_id": f"eq.{ledger.id}", "select": "id"})
        if category_ids
        else [],
    )
    if not account:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Choose an account of this budget")
    if category_ids and not categories:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Choose a category of this budget")
    check_person(db, ledger, body.assignee_id, "The reminder's person")


def not_a_loan(row: dict[str, Any]) -> None:
    if row.get("loan_id"):
        raise HTTPException(status.HTTP_409_CONFLICT, "These are a loan's installments: change them under Loans")


def with_next(rows: list[dict[str, Any]], occurrences: list[dict[str, Any]], today: date) -> list[Recurring]:
    result = []
    for r in rows:
        open_ = sorted(o["due_date"] for o in occurrences if o["recurring_id"] == r["id"] and o["status"] == "planned")
        upcoming = [d for d in open_ if d >= today.isoformat()]
        result.append(Recurring(**r, next_due=upcoming[0] if upcoming else None,
                                overdue=sum(1 for d in open_ if d < today.isoformat())))
    return sorted(result, key=lambda r: (not r.active, r.next_due or date.max, r.name.lower()))


@router.get("/ledgers/{ledger_id}/recurring", response_model=list[Recurring])
def list_recurring(ledger_id: UUID, db: SupabaseDep, today: TodayParam = None) -> list[Recurring]:
    day = today or date.today()
    sync_ledger(db, read_ledger(db, ledger_id), day)
    rows, occurrences = parallel(
        lambda: db.rest("GET", RECURRING, params={"ledger_id": f"eq.{ledger_id}", "select": RECURRING_COLUMNS}),
        lambda: db.rest("GET", OCCURRENCES, params={"ledger_id": f"eq.{ledger_id}", "status": "eq.planned", "select": "recurring_id,due_date,status"}),
    )
    return with_next(rows, occurrences, day)


@router.post("/ledgers/{ledger_id}/recurring", response_model=Recurring, status_code=status.HTTP_201_CREATED)
def create_recurring(ledger_id: UUID, body: RecurringIn, db: SupabaseDep, today: TodayParam = None) -> Recurring:
    ledger = read_ledger(db, ledger_id)
    check_recurring(db, ledger, body)
    row = db.rest("POST", RECURRING, params={"select": RECURRING_COLUMNS}, json={**body.model_dump(mode="json"), "ledger_id": str(ledger_id)})[0]
    sync_ledger(db, ledger, today or date.today())
    return Recurring(**row)


@router.put("/recurring/{recurring_id}", response_model=Recurring)
def replace_recurring(recurring_id: UUID, body: RecurringIn, db: SupabaseDep, today: TodayParam = None) -> Recurring:
    """Changes apply from today on: upcoming unpaid occurrences (and reminders) are made again."""
    day = today or date.today()
    current = one_or_404(db.rest("GET", RECURRING, params={"id": f"eq.{recurring_id}", "select": "ledger_id,loan_id"}), "Recurring item")
    not_a_loan(current)
    ledger = read_ledger(db, current["ledger_id"])
    check_recurring(db, ledger, body)
    drop_future(db, recurring_id, day)
    row = db.rest("PATCH", RECURRING, params={"id": f"eq.{recurring_id}", "select": RECURRING_COLUMNS}, json=body.model_dump(mode="json"))[0]
    sync_ledger(db, ledger, day)
    return Recurring(**row)


@router.delete("/recurring/{recurring_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_recurring(recurring_id: UUID, db: SupabaseDep, today: TodayParam = None) -> Response:
    """Removes it with its open reminders; payments already recorded stay as transactions."""
    not_a_loan(one_or_404(db.rest("GET", RECURRING, params={"id": f"eq.{recurring_id}", "select": "id,loan_id"}), "Recurring item"))
    open_ = db.rest("GET", OCCURRENCES, params={"recurring_id": f"eq.{recurring_id}", "status": "eq.planned", "select": "id"})
    delete_linked_tasks(db, SOURCE, [o["id"] for o in open_])
    db.rest("DELETE", RECURRING, params={"id": f"eq.{recurring_id}"}, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/ledgers/{ledger_id}/occurrences", response_model=list[Occurrence])
def list_occurrences(
    ledger_id: UUID, db: SupabaseDep, start: date, end: date, include_overdue: bool = True
) -> list[Occurrence]:
    """Occurrences due between start and end (plus older unpaid ones), soonest first."""
    if (end - start).days > AHEAD_DAYS or end < start:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Give a range of 0–{AHEAD_DAYS} days")
    window = f"and(due_date.gte.{start},due_date.lte.{end})"
    overdue = f",and(due_date.lt.{start},status.eq.planned)" if include_overdue else ""
    _, rows = parallel(
        lambda: read_ledger(db, ledger_id),
        lambda: db.rest(
            "GET",
            OCCURRENCES,
            params={"ledger_id": f"eq.{ledger_id}", "or": f"({window}{overdue})", "select": OCCURRENCE_WITH_RECURRING, "order": "due_date.asc"},
        ),
    )
    return [occurrence(r) for r in rows]


@router.post("/occurrences/{occurrence_id}/pay", response_model=Occurrence)
def pay_occurrence(occurrence_id: UUID, db: SupabaseDep, body: PayIn | None = None) -> Occurrence:
    occ = read_occurrence(db, occurrence_id)
    if occ["status"] != "planned":
        raise HTTPException(status.HTTP_409_CONFLICT, "Already paid or skipped")
    body = body or PayIn()
    if body.amount is not None and (body.amount > 0) != (to_money(occ["amount"]) > 0):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The amount must go the same way as planned")
    day = body.date or date.today()
    paid = pay(db, occ, day, body.amount)
    set_linked_task_done(db, SOURCE, str(occurrence_id), True, day)
    return occurrence(paid)


@router.post("/occurrences/{occurrence_id}/skip", response_model=Occurrence)
def skip_occurrence(occurrence_id: UUID, db: SupabaseDep) -> Occurrence:
    """Not this time: no payment, and its reminder goes away."""
    occ = read_occurrence(db, occurrence_id)
    if occ["status"] != "planned":
        raise HTTPException(status.HTTP_409_CONFLICT, "Already paid or skipped")
    delete_linked_tasks(db, SOURCE, [str(occurrence_id)])
    row = db.rest(
        "PATCH", OCCURRENCES, params={"id": f"eq.{occurrence_id}", "select": OCCURRENCE_WITH_RECURRING},
        json={"status": "skipped", "task_id": None},
    )[0]
    return occurrence(row)


@router.post("/occurrences/{occurrence_id}/reopen", response_model=Occurrence)
def reopen_occurrence(occurrence_id: UUID, db: SupabaseDep, today: TodayParam = None) -> Occurrence:
    """Undo paying (the transaction goes) or skipping (the reminder comes back)."""
    occ = read_occurrence(db, occurrence_id)
    if occ["status"] == "paid":
        row = unpay(db, occ)
        set_linked_task_done(db, SOURCE, str(occurrence_id), False)
    elif occ["status"] == "skipped":
        row = db.rest(
            "PATCH", OCCURRENCES, params={"id": f"eq.{occurrence_id}", "select": OCCURRENCE_WITH_RECURRING},
            json={"status": "planned"},
        )[0]
        sync_ledger(db, read_ledger(db, occ["ledger_id"]), today or date.today())
    else:
        row = occ
    return occurrence(row)


# --- launcher glance -------------------------------------------------------------------------------

GLANCE_DAYS = 7


class Glance(BaseModel):
    #: One line for the Budget tile on the launcher.
    line: str


def glance_line(bills: list[dict[str, Any]], currencies: dict[str, str], today: date) -> str:
    """Unpaid bills (negative occurrences) overdue or due within a week, across the user's budgets."""
    if not bills:
        return "No bills due this week"
    overdue = sum(1 for b in bills if b["due_date"] < today.isoformat())
    soon = len(bills) - overdue
    totals: dict[str, Any] = {}
    for b in bills:
        currency = currencies.get(b["ledger_id"], "PLN")
        totals[currency] = totals.get(currency, 0) + abs(to_money(b["amount"]))
    parts = [f"{overdue} {'bill' if overdue == 1 else 'bills'} overdue"] if overdue else []
    if soon:
        parts.append(f"{soon} due this week" if parts else f"{soon} {'bill' if soon == 1 else 'bills'} due this week")
    amount = " + ".join(money_text(total, currency) for currency, total in totals.items())
    return f"{', '.join(parts)} · {amount}"


@router.get("/glance", response_model=Glance)
def glance(db: SupabaseDep, today: TodayParam = None) -> Glance:
    day = today or date.today()
    bills, ledgers = parallel(
        lambda: db.rest("GET", OCCURRENCES, params={
            "status": "eq.planned", "amount": "lt.0", "due_date": f"lte.{day + timedelta(days=GLANCE_DAYS)}",
            "select": "ledger_id,due_date,amount",
        }),
        lambda: db.rest("GET", LEDGERS, params={"select": "id,currency"}),
    )
    return Glance(line=glance_line(bills, {l["id"]: l["currency"] for l in ledgers}, day))
