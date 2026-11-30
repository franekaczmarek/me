"""Investments (IKE, IKZE, brokerage, deposits, bonds, crypto) and the budget's net worth.

Each investment is a list of entries (`portfolio.py` works out value, gain, XIRR, history). A deposit
from a budget account (or a withdrawal into one) also records a one-sided transfer in that account
(`transfer_id` set, so it isn't spending or income; `investment_id` marks where it went); deleting the
entry deletes that transaction. Net worth = budget accounts + investments − loans still to repay.
"""

import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import BaseModel, StringConstraints, model_validator

from app.apps.budget.loan_schedule import summarize
from app.apps.budget.loans import LOAN_COLUMNS, LOANS, OVERPAYMENTS, RATES, changes_of, overpayments_of, terms_of
from app.apps.budget.money import Money, to_money
from app.apps.budget.portfolio import Entry, combined_history, figures, history
from app.apps.budget.recurring import TodayParam
from app.apps.budget.router import ACCOUNTS, TRANSACTIONS, read_ledger, with_balances
from app.apps.budget.schemas import ACCOUNT_COLUMNS
from app.core.supabase import Supabase, SupabaseDep, one_or_404, parallel
from app.ecosystem.households import rpc

router = APIRouter(prefix="/budget", tags=["budget"])

INVESTMENTS = "budget_investments"
ENTRIES = "budget_investment_entries"
INVESTMENT_COLUMNS = "id,ledger_id,name,kind,archived"
ENTRY_COLUMNS = "id,investment_id,date,kind,amount,account_id,transaction_id,note"

InvestmentKind = Literal["ike", "ikze", "brokerage", "deposit", "bonds", "crypto", "other"]
EntryKind = Literal["deposit", "withdrawal", "dividend", "interest", "fee", "value"]


class InvestmentIn(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    kind: InvestmentKind = "brokerage"
    archived: bool = False


class EntryIn(BaseModel):
    date: date
    kind: EntryKind
    #: Positive; for "value" the investment's total value that day.
    amount: Money
    #: Deposits/withdrawals: the budget account the money came from or went to (recorded there too).
    account_id: UUID | None = None
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""

    @model_validator(mode="after")
    def _valid(self) -> Self:
        if self.amount < 0 or (self.amount == 0 and self.kind != "value"):
            raise ValueError("The amount must be more than zero")
        if self.account_id and self.kind not in ("deposit", "withdrawal"):
            raise ValueError("Only deposits and withdrawals come from or go to an account")
        return self


class EntryOut(BaseModel):
    id: UUID
    investment_id: UUID
    date: date
    kind: EntryKind
    amount: Money
    account_id: UUID | None
    transaction_id: UUID | None
    note: str


class PointOut(BaseModel):
    date: date
    value: Money
    invested: Money


class Investment(BaseModel):
    id: UUID
    ledger_id: UUID
    name: str
    kind: InvestmentKind
    archived: bool
    value: Money
    invested: Money
    gain: Money
    return_rate: Decimal | None
    xirr: float | None
    income: Money
    fees: Money
    last_valued: date | None


class InvestmentDetail(Investment):
    entries: list[EntryOut]
    history: list[PointOut]


class Portfolio(BaseModel):
    investments: list[Investment]
    value: Money
    invested: Money
    gain: Money
    history: list[PointOut]


class NetWorth(BaseModel):
    accounts: Money
    investments: Money
    loans: Money
    total: Money


def entries_of(rows: list[dict[str, Any]]) -> list[Entry]:
    return [Entry(date.fromisoformat(str(r["date"])), r["kind"], to_money(r["amount"])) for r in rows]


def investment_out(row: dict[str, Any], rows: list[dict[str, Any]], today: date) -> dict[str, Any]:
    f = figures(entries_of(rows), today)
    return {**row, "value": f.value, "invested": f.invested, "gain": f.gain, "return_rate": f.return_rate, "xirr": f.xirr,
            "income": f.income, "fees": f.fees, "last_valued": f.last_valued}


def points(items: list[Any]) -> list[PointOut]:
    return [PointOut(date=p.date, value=p.value, invested=p.invested) for p in items]


def load_ledger_investments(db: Supabase, ledger_id: UUID | str) -> tuple[list[dict[str, Any]], dict[str, list[dict[str, Any]]]]:
    rows, entries = parallel(
        lambda: db.rest("GET", INVESTMENTS, params={"ledger_id": f"eq.{ledger_id}", "select": INVESTMENT_COLUMNS, "order": "archived,name"}),
        lambda: db.rest("GET", ENTRIES, params={"ledger_id": f"eq.{ledger_id}", "select": ENTRY_COLUMNS}),
    )
    by_investment: dict[str, list[dict[str, Any]]] = {}
    for e in entries:
        by_investment.setdefault(e["investment_id"], []).append(e)
    return rows, by_investment


def detail(db: Supabase, investment_id: UUID | str, today: date) -> InvestmentDetail:
    row, entries = parallel(
        lambda: db.rest("GET", INVESTMENTS, params={"id": f"eq.{investment_id}", "select": INVESTMENT_COLUMNS}),
        lambda: db.rest("GET", ENTRIES, params={"investment_id": f"eq.{investment_id}", "select": ENTRY_COLUMNS,
                                                "order": "date.desc,created_at.desc"}),
    )
    row = one_or_404(row, "Investment")
    return InvestmentDetail(**investment_out(row, entries, today), entries=entries,
                            history=points(history(entries_of(entries), today)))


# --- endpoints ------------------------------------------------------------------------------------


@router.get("/ledgers/{ledger_id}/investments", response_model=Portfolio)
def list_investments(ledger_id: UUID, db: SupabaseDep, today: TodayParam = None) -> Portfolio:
    day = today or date.today()
    _, (rows, by_investment) = parallel(lambda: read_ledger(db, ledger_id), lambda: load_ledger_investments(db, ledger_id))
    items = [Investment(**investment_out(r, by_investment.get(r["id"], []), day)) for r in rows]
    active = [r for r in rows if not r["archived"]]
    return Portfolio(
        investments=items,
        value=sum((i.value for i in items), Decimal(0)),
        invested=sum((i.invested for i in items), Decimal(0)),
        gain=sum((i.gain for i in items), Decimal(0)),
        history=points(combined_history([entries_of(by_investment.get(r["id"], [])) for r in active], day)),
    )


@router.post("/ledgers/{ledger_id}/investments", response_model=InvestmentDetail, status_code=status.HTTP_201_CREATED)
def create_investment(ledger_id: UUID, body: InvestmentIn, db: SupabaseDep, today: TodayParam = None) -> InvestmentDetail:
    read_ledger(db, ledger_id)
    row = db.rest("POST", INVESTMENTS, params={"select": "id"}, json={**body.model_dump(), "ledger_id": str(ledger_id)})[0]
    return detail(db, row["id"], today or date.today())


@router.get("/investments/{investment_id}", response_model=InvestmentDetail)
def read_investment(investment_id: UUID, db: SupabaseDep, today: TodayParam = None) -> InvestmentDetail:
    return detail(db, investment_id, today or date.today())


@router.put("/investments/{investment_id}", response_model=InvestmentDetail)
def replace_investment(investment_id: UUID, body: InvestmentIn, db: SupabaseDep, today: TodayParam = None) -> InvestmentDetail:
    one_or_404(db.rest("PATCH", INVESTMENTS, params={"id": f"eq.{investment_id}", "select": "id"}, json=body.model_dump()), "Investment")
    return detail(db, investment_id, today or date.today())


@router.delete("/investments/{investment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_investment(investment_id: UUID, db: SupabaseDep) -> Response:
    """Removes it with its entries; money already moved stays in the accounts' history."""
    one_or_404(db.rest("DELETE", INVESTMENTS, params={"id": f"eq.{investment_id}", "select": "id"}), "Investment")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/investments/{investment_id}/entries", response_model=InvestmentDetail, status_code=status.HTTP_201_CREATED)
def add_entry(investment_id: UUID, body: EntryIn, db: SupabaseDep, today: TodayParam = None) -> InvestmentDetail:
    row = one_or_404(db.rest("GET", INVESTMENTS, params={"id": f"eq.{investment_id}", "select": "ledger_id,name"}), "Investment")
    transaction_id = None
    if body.account_id:
        account = db.rest("GET", ACCOUNTS, params={"id": f"eq.{body.account_id}", "ledger_id": f"eq.{row['ledger_id']}", "select": "id"})
        if not account:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Choose an account of this budget")
        deposit = body.kind == "deposit"
        transaction_id = db.rest("POST", TRANSACTIONS, params={"select": "id"}, json={
            "ledger_id": row["ledger_id"], "account_id": str(body.account_id), "date": body.date.isoformat(),
            "amount": f"{-body.amount if deposit else body.amount:.2f}",
            "description": f"{'Deposit to' if deposit else 'Withdrawal from'} {row['name']}"[:200],
            "status": "actual", "transfer_id": str(uuid.uuid4()), "investment_id": str(investment_id),
        })[0]["id"]
    db.rest("POST", ENTRIES, json={
        **body.model_dump(mode="json"), "ledger_id": row["ledger_id"], "investment_id": str(investment_id),
        "transaction_id": transaction_id,
    }, prefer="return=minimal")
    return detail(db, investment_id, today or date.today())


@router.delete("/investment-entries/{entry_id}", response_model=InvestmentDetail)
def delete_entry(entry_id: UUID, db: SupabaseDep, today: TodayParam = None) -> InvestmentDetail:
    """Removes it, with the transaction it recorded in a budget account."""
    row = one_or_404(db.rest("DELETE", ENTRIES, params={"id": f"eq.{entry_id}", "select": "investment_id,transaction_id"}), "Entry")
    if row["transaction_id"]:
        db.rest("DELETE", TRANSACTIONS, params={"id": f"eq.{row['transaction_id']}"}, prefer="return=minimal")
    return detail(db, row["investment_id"], today or date.today())


@router.get("/ledgers/{ledger_id}/net-worth", response_model=NetWorth)
def net_worth(ledger_id: UUID, db: SupabaseDep, today: TodayParam = None) -> NetWorth:
    day = today or date.today()
    _, accounts, balances, (rows, by_investment), loans, rates, ops = parallel(
        lambda: read_ledger(db, ledger_id),
        lambda: db.rest("GET", ACCOUNTS, params={"ledger_id": f"eq.{ledger_id}", "select": ACCOUNT_COLUMNS}),
        lambda: rpc(db, "budget_account_balances", p_ledger=str(ledger_id)),
        lambda: load_ledger_investments(db, ledger_id),
        lambda: db.rest("GET", LOANS, params={"ledger_id": f"eq.{ledger_id}", "select": LOAN_COLUMNS}),
        lambda: db.rest("GET", RATES, params={"ledger_id": f"eq.{ledger_id}", "select": "loan_id,from_date,rate"}),
        lambda: db.rest("GET", OVERPAYMENTS, params={"ledger_id": f"eq.{ledger_id}", "select": "loan_id,date,amount,effect"}),
    )
    cash = sum((a.balance for a in with_balances(accounts, balances)), Decimal(0))
    invested = sum((figures(entries_of(by_investment.get(r["id"], [])), day).value for r in rows), Decimal(0))
    owed = Decimal(0)
    for loan in loans:
        _, summary = summarize(terms_of(loan), changes_of([r for r in rates if r["loan_id"] == loan["id"]]),
                               overpayments_of([o for o in ops if o["loan_id"] == loan["id"]]), day)
        owed += summary.balance
    return NetWorth(accounts=cash, investments=invested, loans=owed, total=cash + invested - owed)
