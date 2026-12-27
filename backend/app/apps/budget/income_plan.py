"""A person's income plan for a year and their contributions to shared budgets.

The plan (salary, bonuses, net income, absences, PIT-2/PPK/costs settings) is private to its owner (RLS).
`payroll.forecast_year` turns it into net pay per month; months whose pay already arrived (income in the
chosen categories of my private budget) use the actual amount. `payroll.smooth` gives the spendable
average and the frozen buffer. A contribution to a shared budget is a percent of that average; its amount
is stored with it, so the household sees the amount but never the salary. Every change recomputes it.
"""

from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from fastapi import APIRouter, HTTPException, Path, Response, status
from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.apps.budget.money import Money, to_money
from app.apps.budget.payroll import Absence, Item, Settings, cents, forecast_year, holidays, smooth
from app.apps.budget.recurring import TodayParam
from app.apps.budget.router import ACCOUNTS, CATEGORIES, LEDGERS, TRANSACTIONS, read_ledger
from app.apps.budget.schemas import CATEGORY_COLUMNS, LEDGER_COLUMNS
from app.apps.tasks import public as tasks
from app.core.supabase import Supabase, SupabaseDep, one_or_404, parallel
from app.ecosystem.events import subscribe
from app.ecosystem.households import rpc

router = APIRouter(prefix="/budget", tags=["budget"])

PLANS = "budget_income_plans"
ITEMS = "budget_income_items"
ABSENCES = "budget_income_absences"
CONTRIBUTIONS = "budget_contributions"
PLAN_COLUMNS = "id,year,pit2,kup_raised,ppk,ppk_employee_pct,ppk_employer_pct,income_category_ids,buffer_account_id"
ITEM_COLUMNS = "id,kind,label,amount,from_month,to_month,months,creative_pct,employer,position"
ABSENCE_COLUMNS = "month,kind,days"
ZERO = Decimal("0.00")
Year = Annotated[int, Path(ge=2000, le=2100)]
Month = Annotated[int, Field(ge=1, le=12)]
Percent = Annotated[Decimal, Field(ge=0, le=100, max_digits=5, decimal_places=2)]


class IncomeSettings(BaseModel):
    pit2: bool = True
    kup_raised: bool = False
    ppk: bool = False
    ppk_employee_pct: Annotated[Decimal, Field(ge=Decimal("0.5"), le=4, decimal_places=2)] = Decimal("2")
    ppk_employer_pct: Annotated[Decimal, Field(ge=Decimal("1.5"), le=4, decimal_places=2)] = Decimal("1.5")
    #: Income categories of my private budget that count as actual pay (empty = "Salary").
    income_category_ids: list[UUID] = []
    #: An account of my private budget that holds the frozen money.
    buffer_account_id: UUID | None = None


class ItemIn(BaseModel):
    kind: Literal["salary", "bonus", "net"]
    label: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] = ""
    #: Gross a month (salary), gross once (bonus) or net (net).
    amount: Money
    from_month: Month = 1
    to_month: Month = 12
    #: Months a bonus is paid (empty: from_month only).
    months: list[Month] = []
    creative_pct: Percent = Decimal("0")
    employer: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] = ""
    position: int = 0

    @model_validator(mode="after")
    def _valid(self) -> Self:
        if self.amount <= 0:
            raise ValueError("The amount must be more than zero")
        if self.from_month > self.to_month:
            raise ValueError("The first month must come before the last one")
        if self.kind == "net" and self.creative_pct:
            raise ValueError("Net income has no tax costs")
        self.months = sorted(set(self.months))
        return self


class ItemOut(ItemIn):
    id: UUID


class AbsenceIn(BaseModel):
    month: Month
    kind: Literal["sick", "unpaid"]
    #: 0 removes the absence.
    days: Annotated[int, Field(ge=0, le=31)]


class DaysOffIn(BaseModel):
    start_date: date
    end_date: date
    kind: Literal["sick", "unpaid"]

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        if self.end_date < self.start_date:
            raise ValueError("The last day must not be before the first one")
        return self


class DaysOffOut(DaysOffIn):
    id: UUID


class ContributionIn(BaseModel):
    #: Percent of my average net pay; null stops contributing.
    percent: Percent | None


class PayMonth(BaseModel):
    month: int
    working_days: int
    gross: Money
    sick_pay: Money
    social: Money
    health: Money
    costs: Money
    pit: Money
    ppk_employee: Money
    ppk_employer: Money
    other_net: Money
    #: Forecast net pay.
    net: Money
    #: Pay that arrived (income in the chosen categories), if any.
    actual: Money | None
    #: Actual where known, else the forecast.
    expected: Money
    #: Positive = frozen this month, negative = taken from the buffer.
    to_buffer: Money
    buffer: Money


class Contribution(BaseModel):
    ledger_id: UUID
    ledger_name: str
    percent: Decimal
    monthly: Money


class BufferAccount(BaseModel):
    account_id: UUID
    name: str
    balance: Money
    #: What the buffer should hold now (after the last month with pay).
    planned: Money


class IncomePlan(BaseModel):
    year: int
    #: False until something is saved (the settings shown are the defaults).
    exists: bool
    #: The tax year whose rules were used (the latest known one for a later year).
    params_year: int
    settings: IncomeSettings
    items: list[ItemOut]
    #: Days counted per month without dates (entered before the calendar kept them).
    absences: list[AbsenceIn]
    #: Sick and unpaid leave from the calendar.
    days_off: list[DaysOffOut]
    months: list[PayMonth]
    gross: Money
    #: Net pay of the year: actual where known, else forecast.
    net: Money
    #: What can be spent every month (the year's net / 12).
    average: Money
    pit_advances: Money
    annual_pit: Money
    #: Positive = tax to pay next spring, negative = refund.
    settlement: Money
    #: First month the buffer would be short (pay comes later than it is spent).
    short_from: int | None
    lowest_buffer: Money
    contributions: list[Contribution]
    #: Average minus contributions: left for my private budget each month.
    spendable: Money
    buffer: BufferAccount | None


# --- pure ----------------------------------------------------------------------------------------


def settings_of(row: dict[str, Any] | None) -> IncomeSettings:
    return IncomeSettings() if row is None else IncomeSettings.model_validate(row)


def item_of(row: dict[str, Any]) -> Item:
    return Item(
        kind=row["kind"], amount=to_money(row["amount"]), from_month=row["from_month"], to_month=row["to_month"],
        months=tuple(row.get("months") or ()), creative_pct=Decimal(str(row.get("creative_pct") or 0)), employer=row.get("employer") or "",
    )


def actual_pay(transactions: list[dict[str, Any]], year: int, today: date) -> dict[int, Decimal]:
    """Pay received per month, for months up to today's (a month without pay keeps its forecast)."""
    totals: dict[int, Decimal] = {}
    for t in transactions:
        day = date.fromisoformat(t["date"])
        if day.year != year or (day.year, day.month) > (today.year, today.month):
            continue
        totals[day.month] = totals.get(day.month, ZERO) + to_money(t["amount"])
    return {m: amount for m, amount in totals.items() if amount > 0}


def absences_of(found: list[tasks.Absence], year: int) -> list[Absence]:
    """Calendar leave as payroll days: sick leave in calendar days, unpaid leave in working days."""
    free = holidays(year)
    counts: dict[tuple[int, str], int] = {}
    for day, kind in tasks.absence_kinds(found, date(year, 1, 1), date(year, 12, 31)).items():
        if kind == "sick" or (kind == "unpaid" and day.weekday() < 5 and day not in free):
            counts[day.month, kind] = counts.get((day.month, kind), 0) + 1
    return [Absence(month=month, kind=kind, days=days) for (month, kind), days in sorted(counts.items())]


def build_plan(
    year: int,
    today: date,
    plan: dict[str, Any] | None,
    transactions: list[dict[str, Any]],
    contributions: list[dict[str, Any]],
    buffer_account: dict[str, Any] | None,
    leave: list[tasks.Absence] | None = None,
) -> IncomePlan:
    settings = settings_of(plan)
    item_rows = sorted((plan or {}).get("items") or [], key=lambda r: (r.get("position", 0), r["kind"], r["from_month"]))
    absence_rows = sorted((plan or {}).get("absences") or [], key=lambda r: (r["month"], r["kind"]))
    absences = [Absence(month=a["month"], kind=a["kind"], days=a["days"]) for a in absence_rows]
    leave = leave or []
    forecast = forecast_year(
        year,
        Settings(pit2=settings.pit2, kup_raised=settings.kup_raised, ppk=settings.ppk,
                 ppk_employee_pct=settings.ppk_employee_pct, ppk_employer_pct=settings.ppk_employer_pct),
        [item_of(r) for r in item_rows],
        absences + absences_of(leave, year),
    )
    actual = actual_pay(transactions, year, today)
    smoothing = smooth([m.net for m in forecast.months], actual)
    months = [
        PayMonth(
            month=m.month, working_days=m.working_days, gross=m.gross, sick_pay=m.sick_pay, social=m.social, health=m.health,
            costs=m.costs + m.creative_costs, pit=m.pit, ppk_employee=m.ppk_employee, ppk_employer=m.ppk_employer,
            other_net=m.other_net, net=m.net, actual=actual.get(m.month), expected=s.expected, to_buffer=s.to_buffer, buffer=s.buffer,
        )
        for m, s in zip(forecast.months, smoothing.months, strict=True)
    ]
    given = [
        Contribution(ledger_id=c["ledger_id"], ledger_name=(c.get("ledger") or {}).get("name", ""), percent=Decimal(str(c["percent"])),
                     monthly=to_money(c["monthly"]))
        for c in contributions
    ]
    buffer = None
    if buffer_account is not None:
        paid = [m for m in months if m.actual is not None]
        buffer = BufferAccount(account_id=buffer_account["id"], name=buffer_account["name"], balance=to_money(buffer_account["balance"]),
                               planned=paid[-1].buffer if paid else ZERO)
    return IncomePlan(
        year=year,
        exists=plan is not None,
        params_year=forecast.params_year,
        settings=settings,
        items=[ItemOut.model_validate(r) for r in item_rows],
        absences=[AbsenceIn.model_validate(a) for a in absence_rows],
        days_off=[DaysOffOut(id=a.id, start_date=a.start, end_date=a.end, kind=a.kind) for a in leave if a.kind != "day_off"],
        months=months,
        gross=forecast.gross,
        net=sum((m.expected for m in months), ZERO),
        average=smoothing.average,
        pit_advances=forecast.pit_advances,
        annual_pit=forecast.annual_pit,
        settlement=forecast.settlement,
        short_from=smoothing.short_from,
        lowest_buffer=smoothing.lowest,
        contributions=given,
        spendable=smoothing.average - sum((c.monthly for c in given), ZERO),
        buffer=buffer,
    )


def contribution_amount(average: Decimal, percent: Decimal) -> Decimal:
    return max(cents(average * percent / 100), ZERO)


# --- database ------------------------------------------------------------------------------------


def private_ledger(db: Supabase) -> dict[str, Any] | None:
    rows = db.rest(
        "GET",
        LEDGERS,
        params={"household_id": "is.null", "owner_id": f"eq.{db.user_id}", "select": LEDGER_COLUMNS, "order": "created_at.asc", "limit": "1"},
    )
    return rows[0] if rows else None


def read_plan_row(db: Supabase, year: int) -> dict[str, Any] | None:
    rows = db.rest(
        "GET",
        PLANS,
        params={
            "year": f"eq.{year}",
            "user_id": f"eq.{db.user_id}",
            "select": f"{PLAN_COLUMNS},items:{ITEMS}({ITEM_COLUMNS}),absences:{ABSENCES}({ABSENCE_COLUMNS})",
        },
    )
    return rows[0] if rows else None


def pay_categories(categories: list[dict[str, Any]], chosen: list[str]) -> list[str]:
    """The chosen income categories with their subcategories; "Salary" when none are chosen."""
    income = [c for c in categories if c["kind"] == "income"]
    roots = set(chosen) or {c["id"] for c in income if c["parent_id"] is None and c["name"].strip().lower() == "salary"}
    return [c["id"] for c in income if c["id"] in roots or c["parent_id"] in roots]


def load(db: Supabase, year: int, today: date) -> IncomePlan:
    plan, ledger, contributions, leave = parallel(
        lambda: read_plan_row(db, year),
        lambda: private_ledger(db),
        lambda: db.rest(
            "GET",
            CONTRIBUTIONS,
            params={"user_id": f"eq.{db.user_id}", "year": f"eq.{year}", "select": "ledger_id,percent,monthly,ledger:budget_ledgers(name)"},
        ),
        lambda: tasks.read_absences(db, date(year, 1, 1), date(year, 12, 31)),
    )
    transactions: list[dict[str, Any]] = []
    buffer_account = None
    if ledger is not None:
        settings = settings_of(plan)
        account_id = str(settings.buffer_account_id) if settings.buffer_account_id else None
        categories, accounts, balances = parallel(
            lambda: db.rest("GET", CATEGORIES, params={"ledger_id": f"eq.{ledger['id']}", "select": CATEGORY_COLUMNS}),
            lambda: db.rest("GET", ACCOUNTS, params={"id": f"eq.{account_id}", "ledger_id": f"eq.{ledger['id']}", "select": "id,name,opening_balance"})
            if account_id
            else [],
            lambda: rpc(db, "budget_account_balances", p_ledger=ledger["id"]) if account_id else [],
        )
        ids = pay_categories(categories, [str(c) for c in settings.income_category_ids])
        if ids:
            transactions = db.rest(
                "GET",
                TRANSACTIONS,
                params={
                    "ledger_id": f"eq.{ledger['id']}", "status": "eq.actual", "transfer_id": "is.null", "category_id": f"in.({','.join(ids)})",
                    "and": f"(date.gte.{year}-01-01,date.lt.{year + 1}-01-01)", "select": "date,amount",
                },
            )
        if accounts:
            by_id = {str(b["account_id"]): b["balance"] for b in balances}
            buffer_account = {**accounts[0], "balance": by_id.get(accounts[0]["id"], accounts[0]["opening_balance"])}
    return build_plan(year, today, plan, transactions, contributions, buffer_account, leave)


def sync_contributions(db: Supabase, out: IncomePlan) -> IncomePlan:
    """Brings the stored contribution amounts in line with the plan's average."""
    changed = False
    for c in out.contributions:
        amount = contribution_amount(out.average, c.percent)
        if amount != c.monthly:
            db.rest(
                "PATCH",
                CONTRIBUTIONS,
                params={"ledger_id": f"eq.{c.ledger_id}", "user_id": f"eq.{db.user_id}", "year": f"eq.{out.year}"},
                json={"monthly": f"{amount:.2f}"},
                prefer="return=minimal",
            )
            c.monthly = amount
            changed = True
    if changed:
        out.spendable = out.average - sum((c.monthly for c in out.contributions), ZERO)
    return out


def ensure_plan(db: Supabase, year: int) -> str:
    rows = db.rest(
        "POST",
        PLANS,
        params={"on_conflict": "user_id,year", "select": "id"},
        json={"year": year, "user_id": db.user_id},
        prefer="return=representation,resolution=merge-duplicates",
    )
    return rows[0]["id"]


def check_settings(db: Supabase, body: IncomeSettings) -> None:
    if not body.income_category_ids and body.buffer_account_id is None:
        return
    ledger = private_ledger(db)
    if ledger is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Open your budget first")
    categories, accounts = parallel(
        lambda: db.rest("GET", CATEGORIES, params={"ledger_id": f"eq.{ledger['id']}", "kind": "eq.income", "select": "id"}),
        lambda: db.rest("GET", ACCOUNTS, params={"ledger_id": f"eq.{ledger['id']}", "select": "id"}) if body.buffer_account_id else [],
    )
    if not {str(c) for c in body.income_category_ids} <= {c["id"] for c in categories}:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick income categories of your own budget")
    if body.buffer_account_id and str(body.buffer_account_id) not in {a["id"] for a in accounts}:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick an account of your own budget")


def today_or_now(today: date | None) -> date:
    return today or date.today()


def item_json(body: ItemIn) -> dict[str, Any]:
    data = body.model_dump(mode="json")
    data["amount"] = f"{body.amount:.2f}"
    return data


def on_absences_changed(db: Supabase, start: date, end: date, **_: Any) -> None:
    """Leave changes the pay forecast, and with it what I give shared budgets (only in years I planned)."""
    rows = db.rest(
        "GET",
        PLANS,
        params={"user_id": f"eq.{db.user_id}", "and": f"(year.gte.{start.year},year.lte.{end.year})", "select": "year"},
    )
    for row in rows:
        sync_contributions(db, load(db, row["year"], date.today()))


def register() -> None:
    subscribe("calendar.absences_changed", on_absences_changed)


# --- routes --------------------------------------------------------------------------------------


@router.get("/income-plans/{year}", response_model=IncomePlan)
def get_income_plan(year: Year, db: SupabaseDep, today: TodayParam = None) -> IncomePlan:
    return load(db, year, today_or_now(today))


@router.put("/income-plans/{year}", response_model=IncomePlan)
def save_settings(year: Year, body: IncomeSettings, db: SupabaseDep, today: TodayParam = None) -> IncomePlan:
    check_settings(db, body)
    data = body.model_dump(mode="json")
    db.rest(
        "POST",
        PLANS,
        params={"on_conflict": "user_id,year"},
        json={**data, "year": year, "user_id": db.user_id},
        prefer="return=minimal,resolution=merge-duplicates",
    )
    return sync_contributions(db, load(db, year, today_or_now(today)))


@router.post("/income-plans/{year}/items", response_model=IncomePlan, status_code=status.HTTP_201_CREATED)
def add_item(year: Year, body: ItemIn, db: SupabaseDep, today: TodayParam = None) -> IncomePlan:
    plan_id = ensure_plan(db, year)
    db.rest("POST", ITEMS, json={**item_json(body), "plan_id": plan_id, "user_id": db.user_id}, prefer="return=minimal")
    return sync_contributions(db, load(db, year, today_or_now(today)))


def item_year(db: Supabase, item_id: UUID) -> int:
    row = one_or_404(db.rest("GET", ITEMS, params={"id": f"eq.{item_id}", "select": "plan:budget_income_plans(year)"}), "Income")
    return row["plan"]["year"]


@router.put("/income-items/{item_id}", response_model=IncomePlan)
def update_item(item_id: UUID, body: ItemIn, db: SupabaseDep, today: TodayParam = None) -> IncomePlan:
    year = item_year(db, item_id)
    db.rest("PATCH", ITEMS, params={"id": f"eq.{item_id}"}, json=item_json(body), prefer="return=minimal")
    return sync_contributions(db, load(db, year, today_or_now(today)))


@router.delete("/income-items/{item_id}", response_model=IncomePlan)
def delete_item(item_id: UUID, db: SupabaseDep, today: TodayParam = None) -> IncomePlan:
    year = item_year(db, item_id)
    db.rest("DELETE", ITEMS, params={"id": f"eq.{item_id}"}, prefer="return=minimal")
    return sync_contributions(db, load(db, year, today_or_now(today)))


@router.put("/income-plans/{year}/absences", response_model=IncomePlan)
def set_absence(year: Year, body: AbsenceIn, db: SupabaseDep, today: TodayParam = None) -> IncomePlan:
    plan_id = ensure_plan(db, year)
    key = {"plan_id": f"eq.{plan_id}", "month": f"eq.{body.month}", "kind": f"eq.{body.kind}"}
    if body.days == 0:
        db.rest("DELETE", ABSENCES, params=key, prefer="return=minimal")
    else:
        db.rest(
            "POST",
            ABSENCES,
            params={"on_conflict": "plan_id,month,kind"},
            json={"plan_id": plan_id, "user_id": db.user_id, "month": body.month, "kind": body.kind, "days": body.days},
            prefer="return=minimal,resolution=merge-duplicates",
        )
    return sync_contributions(db, load(db, year, today_or_now(today)))


@router.post("/income-plans/{year}/days-off", response_model=IncomePlan, status_code=status.HTTP_201_CREATED)
def add_days_off(year: Year, body: DaysOffIn, db: SupabaseDep, today: TodayParam = None) -> IncomePlan:
    """Enters leave in the calendar, so the whole app knows about it."""
    tasks.add_absence(db, body.start_date, body.end_date, body.kind)
    return load(db, year, today_or_now(today))


@router.delete("/income-plans/{year}/days-off/{absence_id}", response_model=IncomePlan)
def remove_days_off(year: Year, absence_id: UUID, db: SupabaseDep, today: TodayParam = None) -> IncomePlan:
    tasks.remove_absence(db, absence_id)
    return load(db, year, today_or_now(today))


@router.post("/income-plans/{year}/copy-from/{source}", response_model=IncomePlan)
def copy_plan(year: Year, source: Year, db: SupabaseDep, today: TodayParam = None) -> IncomePlan:
    """Copies another year's settings and income (not absences) into an empty year."""
    old, current = parallel(lambda: read_plan_row(db, source), lambda: read_plan_row(db, year))
    if old is None or not old.get("items"):
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"{source} has no income to copy")
    if current is not None and current.get("items"):
        raise HTTPException(status.HTTP_409_CONFLICT, f"{year} already has income")
    settings = settings_of(old).model_dump(mode="json")
    rows = db.rest(
        "POST",
        PLANS,
        params={"on_conflict": "user_id,year", "select": "id"},
        json={**settings, "year": year, "user_id": db.user_id},
        prefer="return=representation,resolution=merge-duplicates",
    )
    plan_id = rows[0]["id"]
    items = [{**{k: v for k, v in r.items() if k != "id"}, "plan_id": plan_id, "user_id": db.user_id} for r in old["items"]]
    db.rest("POST", ITEMS, json=items, prefer="return=minimal")
    return sync_contributions(db, load(db, year, today_or_now(today)))


@router.put("/ledgers/{ledger_id}/years/{year}/contribution", response_model=IncomePlan)
def set_contribution(ledger_id: UUID, year: Year, body: ContributionIn, db: SupabaseDep, today: TodayParam = None) -> IncomePlan:
    """My percent for a shared budget; the amount comes from my income plan's average."""
    ledger, out = parallel(lambda: read_ledger(db, ledger_id), lambda: load(db, year, today_or_now(today)))
    if not ledger.shared:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Contributions go to a shared budget")
    key = {"ledger_id": f"eq.{ledger_id}", "user_id": f"eq.{db.user_id}", "year": f"eq.{year}"}
    if body.percent is None:
        db.rest("DELETE", CONTRIBUTIONS, params=key, prefer="return=minimal")
        out.contributions = [c for c in out.contributions if c.ledger_id != ledger_id]
    else:
        amount = contribution_amount(out.average, body.percent)
        db.rest(
            "POST",
            CONTRIBUTIONS,
            params={"on_conflict": "ledger_id,user_id,year"},
            json={"ledger_id": str(ledger_id), "user_id": db.user_id, "year": year, "percent": f"{body.percent:.2f}", "monthly": f"{amount:.2f}"},
            prefer="return=minimal,resolution=merge-duplicates",
        )
        out.contributions = [c for c in out.contributions if c.ledger_id != ledger_id] + [
            Contribution(ledger_id=ledger_id, ledger_name=ledger.name, percent=body.percent, monthly=amount)
        ]
    out.spendable = out.average - sum((c.monthly for c in out.contributions), ZERO)
    return out


@router.delete("/income-plans/{year}", status_code=status.HTTP_204_NO_CONTENT)
def delete_income_plan(year: Year, db: SupabaseDep) -> Response:
    """Removes the year's income plan (its contributions stay, at the amounts last worked out)."""
    db.rest("DELETE", PLANS, params={"user_id": f"eq.{db.user_id}", "year": f"eq.{year}"}, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
