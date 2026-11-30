"""Loans: terms, rate changes and overpayments; the schedule is computed (`loan_schedule.py`), never stored.

Each loan has one recurring payment (`budget_recurring.loan_id`) from the account it's paid from:
its `schedule` holds the installment per due date, so occurrences, Bills & income and To-do reminders
follow the schedule. After any change the upcoming unpaid installments are made again. A whole
installment is spending (in the loan's category); an overpayment can be recorded as spending too.
"""

from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.apps.budget.loan_schedule import Installment, Overpayment, RateChange, Schedule, Summary, Terms, build, summarize
from app.apps.budget.money import Money, to_money
from app.apps.budget.recurring import OCCURRENCES, RECURRING, SOURCE, TodayParam, drop_future, sync_ledger
from app.apps.budget.router import ACCOUNTS, CATEGORIES, TRANSACTIONS, read_ledger
from app.apps.budget.schemas import Ledger
from app.apps.tasks.public import delete_linked_tasks
from app.core.supabase import Supabase, SupabaseDep, one_or_404, parallel

router = APIRouter(prefix="/budget", tags=["budget"])

LOANS = "budget_loans"
RATES = "budget_loan_rate_changes"
OVERPAYMENTS = "budget_loan_overpayments"
LOAN_COLUMNS = "id,ledger_id,name,principal,rate,kind,first_payment,months,account_id,category_id"

Rate = Annotated[Decimal, Field(ge=0, lt=100, max_digits=6, decimal_places=3)]
Effect = Literal["shorten", "lower"]


class LoanIn(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    principal: Money
    #: Annual interest rate in percent at the start.
    rate: Rate
    kind: Literal["annuity", "decreasing"] = "annuity"
    #: The first installment's date; its day (1-28) is the payment day.
    first_payment: date
    months: Annotated[int, Field(ge=1, le=600)]
    account_id: UUID
    category_id: UUID | None = None

    @model_validator(mode="after")
    def _valid(self) -> Self:
        if self.principal <= 0:
            raise ValueError("The amount borrowed must be more than zero")
        if self.first_payment.day > 28:
            raise ValueError("Pick a payment day from 1 to 28")
        return self


class RateIn(BaseModel):
    from_date: date
    rate: Rate


class OverpaymentIn(BaseModel):
    date: date
    amount: Money
    effect: Effect
    #: Also record it as spending from the loan's account.
    record: bool = True

    @model_validator(mode="after")
    def _positive(self) -> Self:
        if self.amount <= 0:
            raise ValueError("The overpayment must be more than zero")
        return self


class SimulateIn(BaseModel):
    date: date
    amount: Money


class Row(BaseModel):
    number: int
    date: date
    amount: Money
    principal: Money
    interest: Money
    balance: Money
    rate: Decimal


class RateOut(BaseModel):
    id: UUID
    from_date: date
    rate: Decimal


class OverpaymentOut(BaseModel):
    id: UUID
    date: date
    amount: Money
    effect: Effect
    transaction_id: UUID | None


class Loan(BaseModel):
    id: UUID
    ledger_id: UUID
    name: str
    principal: Money
    rate: Decimal
    kind: Literal["annuity", "decreasing"]
    first_payment: date
    months: int
    account_id: UUID
    category_id: UUID | None
    # As of today (installments assumed paid as scheduled).
    balance: Money
    current_rate: Decimal
    paid_installments: int
    installments_left: int
    interest_paid: Money
    interest_left: Money
    total_interest: Money
    next_date: date | None
    next_amount: Money | None
    end_date: date | None
    #: Interest saved by the overpayments.
    saved: Money
    overpaid: Money


class LoanDetail(Loan):
    rates: list[RateOut]
    overpayments: list[OverpaymentOut]
    schedule: list[Row]


class Outcome(BaseModel):
    total_interest: Money
    #: Compared with the loan as it is now.
    saved: Money
    end_date: date | None
    installments_left: int
    next_amount: Money | None


class Simulation(BaseModel):
    shorten: Outcome
    lower: Outcome


# --- computing ------------------------------------------------------------------------------------


def terms_of(loan: dict[str, Any]) -> Terms:
    return Terms(principal=to_money(loan["principal"]), rate=Decimal(str(loan["rate"])),
                 first_payment=date.fromisoformat(str(loan["first_payment"])), months=loan["months"], kind=loan["kind"])


def changes_of(rates: list[dict[str, Any]]) -> list[RateChange]:
    return [RateChange(date.fromisoformat(str(r["from_date"])), Decimal(str(r["rate"]))) for r in rates]


def overpayments_of(rows: list[dict[str, Any]]) -> list[Overpayment]:
    return [Overpayment(date.fromisoformat(str(o["date"])), to_money(o["amount"]), o["effect"]) for o in rows]


def loan_out(loan: dict[str, Any], schedule: Schedule, summary: Summary, today: date) -> dict[str, Any]:
    left = [i for i in schedule.installments if i.date > today]
    current = left[0].rate if left else (schedule.installments[-1].rate if schedule.installments else Decimal(str(loan["rate"])))
    return {
        **loan,
        "balance": summary.balance, "current_rate": current, "paid_installments": summary.paid_installments,
        "installments_left": len(left), "interest_paid": summary.interest_paid, "interest_left": summary.interest_left,
        "total_interest": schedule.total_interest, "next_date": summary.next.date if summary.next else None,
        "next_amount": summary.next.amount if summary.next else None, "end_date": summary.end_date,
        "saved": summary.saved, "overpaid": sum((o.amount for o in schedule.overpaid), Decimal(0)),
    }


def row_out(i: Installment) -> Row:
    return Row(number=i.number, date=i.date, amount=i.amount, principal=i.principal, interest=i.interest, balance=i.balance, rate=i.rate)


def load(db: Supabase, loan_id: UUID | str) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    loan, rates, ops = parallel(
        lambda: db.rest("GET", LOANS, params={"id": f"eq.{loan_id}", "select": LOAN_COLUMNS}),
        lambda: db.rest("GET", RATES, params={"loan_id": f"eq.{loan_id}", "select": "id,from_date,rate", "order": "from_date"}),
        lambda: db.rest("GET", OVERPAYMENTS, params={"loan_id": f"eq.{loan_id}", "select": "id,date,amount,effect,transaction_id", "order": "date"}),
    )
    return one_or_404(loan, "Loan"), rates, ops


def refresh(db: Supabase, ledger: Ledger, loan: dict[str, Any], rates: list[dict[str, Any]], ops: list[dict[str, Any]], today: date) -> None:
    """Points the loan's recurring payment at the current schedule and remakes upcoming installments."""
    schedule = build(terms_of(loan), changes_of(rates), overpayments_of(ops))
    upcoming = [i for i in schedule.installments if i.date >= today]
    found = db.rest("GET", RECURRING, params={"loan_id": f"eq.{loan['id']}", "select": "id,starts_on"})
    fields: dict[str, Any] = {
        "name": loan["name"], "account_id": loan["account_id"], "category_id": loan["category_id"],
        "amount": f"{-(upcoming[0] if upcoming else schedule.installments[-1]).amount:.2f}" if schedule.installments else "-0.01",
        "schedule": {i.date.isoformat(): f"{-i.amount:.2f}" for i in upcoming},
        "ends_on": schedule.end_date.isoformat() if schedule.end_date else None,
    }
    if found:
        starts_on = date.fromisoformat(found[0]["starts_on"])
        fields["active"] = bool(upcoming) and schedule.end_date is not None and schedule.end_date >= starts_on
        if not fields["active"]:
            fields["ends_on"] = None
        drop_future(db, found[0]["id"], today)
        db.rest("PATCH", RECURRING, params={"id": f"eq.{found[0]['id']}"}, json=fields, prefer="return=minimal")
    else:
        start = upcoming[0].date if upcoming else terms_of(loan).first_payment
        db.rest("POST", RECURRING, json={
            **fields, "ledger_id": loan["ledger_id"], "loan_id": loan["id"], "frequency": "monthly", "every": 1,
            "starts_on": start.isoformat(), "create_task": True, "lead_days": 3, "active": bool(upcoming),
            "ends_on": fields["ends_on"] if upcoming else None,
        }, prefer="return=minimal")
    sync_ledger(db, ledger, today)


def check_refs(db: Supabase, ledger_id: UUID | str, body: LoanIn) -> None:
    account, category = parallel(
        lambda: db.rest("GET", ACCOUNTS, params={"id": f"eq.{body.account_id}", "ledger_id": f"eq.{ledger_id}", "select": "id"}),
        lambda: db.rest("GET", CATEGORIES, params={"id": f"eq.{body.category_id}", "ledger_id": f"eq.{ledger_id}", "select": "kind"})
        if body.category_id else [{"kind": "expense"}],
    )
    if not account:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Choose an account of this budget")
    if not category or category[0]["kind"] != "expense":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Choose a spending category of this budget")


def detail(db: Supabase, loan_id: UUID | str, today: date) -> LoanDetail:
    loan, rates, ops = load(db, loan_id)
    schedule, summary = summarize(terms_of(loan), changes_of(rates), overpayments_of(ops), today)
    return LoanDetail(**loan_out(loan, schedule, summary, today), rates=rates, overpayments=ops,
                      schedule=[row_out(i) for i in schedule.installments])


# --- endpoints ------------------------------------------------------------------------------------


@router.get("/ledgers/{ledger_id}/loans", response_model=list[Loan])
def list_loans(ledger_id: UUID, db: SupabaseDep, today: TodayParam = None) -> list[Loan]:
    day = today or date.today()
    _, loans, rates, ops = parallel(
        lambda: read_ledger(db, ledger_id),
        lambda: db.rest("GET", LOANS, params={"ledger_id": f"eq.{ledger_id}", "select": LOAN_COLUMNS, "order": "created_at"}),
        lambda: db.rest("GET", RATES, params={"ledger_id": f"eq.{ledger_id}", "select": "loan_id,from_date,rate"}),
        lambda: db.rest("GET", OVERPAYMENTS, params={"ledger_id": f"eq.{ledger_id}", "select": "loan_id,date,amount,effect"}),
    )
    result = []
    for loan in loans:
        mine = [r for r in rates if r["loan_id"] == loan["id"]]
        paid = [o for o in ops if o["loan_id"] == loan["id"]]
        schedule, summary = summarize(terms_of(loan), changes_of(mine), overpayments_of(paid), day)
        result.append(Loan(**loan_out(loan, schedule, summary, day)))
    return result


@router.post("/ledgers/{ledger_id}/loans", response_model=LoanDetail, status_code=status.HTTP_201_CREATED)
def create_loan(ledger_id: UUID, body: LoanIn, db: SupabaseDep, today: TodayParam = None) -> LoanDetail:
    day = today or date.today()
    ledger = read_ledger(db, ledger_id)
    check_refs(db, ledger_id, body)
    loan = db.rest("POST", LOANS, params={"select": LOAN_COLUMNS}, json={**body.model_dump(mode="json"), "ledger_id": str(ledger_id)})[0]
    refresh(db, ledger, loan, [], [], day)
    return detail(db, loan["id"], day)


@router.get("/loans/{loan_id}", response_model=LoanDetail)
def read_loan(loan_id: UUID, db: SupabaseDep, today: TodayParam = None) -> LoanDetail:
    return detail(db, loan_id, today or date.today())


@router.put("/loans/{loan_id}", response_model=LoanDetail)
def replace_loan(loan_id: UUID, body: LoanIn, db: SupabaseDep, today: TodayParam = None) -> LoanDetail:
    day = today or date.today()
    current, rates, ops = load(db, loan_id)
    ledger = read_ledger(db, current["ledger_id"])
    check_refs(db, current["ledger_id"], body)
    loan = db.rest("PATCH", LOANS, params={"id": f"eq.{loan_id}", "select": LOAN_COLUMNS}, json=body.model_dump(mode="json"))[0]
    refresh(db, ledger, loan, rates, ops, day)
    return detail(db, loan_id, day)


@router.delete("/loans/{loan_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_loan(loan_id: UUID, db: SupabaseDep) -> Response:
    """Removes the loan with its upcoming installments and reminders; payments already made stay."""
    one_or_404(db.rest("GET", LOANS, params={"id": f"eq.{loan_id}", "select": "id"}), "Loan")
    recurring = db.rest("GET", RECURRING, params={"loan_id": f"eq.{loan_id}", "select": "id"})
    if recurring:
        open_ = db.rest("GET", OCCURRENCES, params={"recurring_id": f"eq.{recurring[0]['id']}", "status": "eq.planned", "select": "id"})
        delete_linked_tasks(db, SOURCE, [o["id"] for o in open_])
    db.rest("DELETE", LOANS, params={"id": f"eq.{loan_id}"}, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/loans/{loan_id}/rates", response_model=LoanDetail, status_code=status.HTTP_201_CREATED)
def add_rate(loan_id: UUID, body: RateIn, db: SupabaseDep, today: TodayParam = None) -> LoanDetail:
    """A new rate from a date (replaces one already set for that date)."""
    day = today or date.today()
    loan, _, _ = load(db, loan_id)
    db.rest("POST", RATES, params={"on_conflict": "loan_id,from_date"},
            json={"ledger_id": loan["ledger_id"], "loan_id": str(loan_id), **body.model_dump(mode="json")},
            prefer="return=minimal,resolution=merge-duplicates")
    loan, rates, ops = load(db, loan_id)
    refresh(db, read_ledger(db, loan["ledger_id"]), loan, rates, ops, day)
    return detail(db, loan_id, day)


@router.delete("/loan-rates/{rate_id}", response_model=LoanDetail)
def delete_rate(rate_id: UUID, db: SupabaseDep, today: TodayParam = None) -> LoanDetail:
    day = today or date.today()
    row = one_or_404(db.rest("DELETE", RATES, params={"id": f"eq.{rate_id}", "select": "loan_id"}), "Rate change")
    loan, rates, ops = load(db, row["loan_id"])
    refresh(db, read_ledger(db, loan["ledger_id"]), loan, rates, ops, day)
    return detail(db, row["loan_id"], day)


@router.post("/loans/{loan_id}/overpayments", response_model=LoanDetail, status_code=status.HTTP_201_CREATED)
def add_overpayment(loan_id: UUID, body: OverpaymentIn, db: SupabaseDep, today: TodayParam = None) -> LoanDetail:
    day = today or date.today()
    loan, rates, ops = load(db, loan_id)
    transaction_id = None
    if body.record:
        transaction_id = db.rest("POST", TRANSACTIONS, params={"select": "id"}, json={
            "ledger_id": loan["ledger_id"], "account_id": loan["account_id"], "date": body.date.isoformat(),
            "amount": f"{-body.amount:.2f}", "description": f"Overpayment · {loan['name']}", "category_id": loan["category_id"],
            "status": "actual",
        })[0]["id"]
    db.rest("POST", OVERPAYMENTS, json={
        "ledger_id": loan["ledger_id"], "loan_id": str(loan_id), "date": body.date.isoformat(),
        "amount": f"{body.amount:.2f}", "effect": body.effect, "transaction_id": transaction_id,
    }, prefer="return=minimal")
    loan, rates, ops = load(db, loan_id)
    refresh(db, read_ledger(db, loan["ledger_id"]), loan, rates, ops, day)
    return detail(db, loan_id, day)


@router.delete("/loan-overpayments/{overpayment_id}", response_model=LoanDetail)
def delete_overpayment(overpayment_id: UUID, db: SupabaseDep, today: TodayParam = None) -> LoanDetail:
    """Removes it, with the spending recorded for it."""
    day = today or date.today()
    row = one_or_404(db.rest("DELETE", OVERPAYMENTS, params={"id": f"eq.{overpayment_id}", "select": "loan_id,transaction_id"}), "Overpayment")
    if row["transaction_id"]:
        db.rest("DELETE", TRANSACTIONS, params={"id": f"eq.{row['transaction_id']}"}, prefer="return=minimal")
    loan, rates, ops = load(db, row["loan_id"])
    refresh(db, read_ledger(db, loan["ledger_id"]), loan, rates, ops, day)
    return detail(db, row["loan_id"], day)


@router.post("/loans/{loan_id}/simulate", response_model=Simulation)
def simulate(loan_id: UUID, body: SimulateIn, db: SupabaseDep, today: TodayParam = None) -> Simulation:
    """What an overpayment would do, either way (nothing is saved)."""
    day = today or date.today()
    loan, rates, ops = load(db, loan_id)
    terms, changes, paid = terms_of(loan), changes_of(rates), overpayments_of(ops)
    now = build(terms, changes, paid)

    def outcome(effect: Effect) -> Outcome:
        s = build(terms, changes, [*paid, Overpayment(body.date, body.amount, effect)])
        left = [i for i in s.installments if i.date > max(day, body.date)]
        return Outcome(total_interest=s.total_interest, saved=now.total_interest - s.total_interest, end_date=s.end_date,
                       installments_left=len([i for i in s.installments if i.date > day]),
                       next_amount=left[0].amount if left else None)

    return Simulation(shorten=outcome("shorten"), lower=outcome("lower"))
