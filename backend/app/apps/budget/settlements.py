"""Settling up in a shared budget: each member's balance, the payments that even it out, and
recording those payments (settlements)."""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import BaseModel, StringConstraints, model_validator

from app.apps.budget.money import Money, to_money
from app.apps.budget.router import ACCOUNTS, TRANSACTIONS, read_ledger
from app.apps.budget.schemas import Ledger
from app.apps.budget.settle import Settlement, from_transactions, simplify, standings
from app.core.supabase import Supabase, SupabaseDep, one_or_404, parallel
from app.ecosystem.households import member_name, rpc

router = APIRouter(prefix="/budget", tags=["budget"])

SETTLEMENTS = "budget_settlements"
PAGE = 1000  # PostgREST's row limit per request
SETTLEMENT_COLUMNS = "id,ledger_id,from_user_id,to_user_id,amount,date,note,created_at"


class Person(BaseModel):
    user_id: UUID
    name: str
    color: str
    is_me: bool
    #: Put into joint accounts (net of withdrawals).
    deposited: Money
    #: Paid personally for shared spending (minus shared income they kept).
    paid: Money
    #: Their part of the spending (minus their part of income).
    share: Money
    #: > 0: ahead (the others owe them, or it's still in the joint accounts); < 0: behind.
    net: Money


class Debt(BaseModel):
    from_user_id: UUID
    from_name: str
    to_user_id: UUID
    to_name: str
    amount: Money


class Balances(BaseModel):
    people: list[Person]
    #: Deposits not spent yet (the sum of everyone's net; the joint accounts' balances may also hold
    #: money that isn't anyone's, e.g. an opening balance).
    unspent_deposits: Money
    #: The fewest payments that settle everything.
    debts: list[Debt]


class SettlementIn(BaseModel):
    from_user_id: UUID
    to_user_id: UUID
    amount: Money
    date: date
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""

    @model_validator(mode="after")
    def _consistent(self) -> "SettlementIn":
        if self.amount <= 0:
            raise ValueError("The amount must be positive")
        if self.from_user_id == self.to_user_id:
            raise ValueError("Choose two different people")
        return self


class SettlementOut(SettlementIn):
    id: UUID
    ledger_id: UUID
    created_at: datetime


def shared_ledger(db: Supabase, ledger_id: UUID) -> Ledger:
    ledger = read_ledger(db, ledger_id)
    if not ledger.shared:
        raise HTTPException(status.HTTP_409_CONFLICT, "Settling up is for shared budgets")
    return ledger


def all_rows(db: Supabase, ledger_id: UUID) -> list[dict[str, Any]]:
    """Every actual transaction of the budget (page by page: there can be thousands)."""
    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        page = db.rest(
            "GET",
            TRANSACTIONS,
            params={
                "ledger_id": f"eq.{ledger_id}", "status": "eq.actual",
                "select": "id,account_id,amount,paid_by,share_mode,transfer_id,shares:budget_transaction_shares(user_id,amount)",
                "order": "id", "limit": str(PAGE), "offset": str(offset),
            },
        )
        rows += page
        if len(page) < PAGE:
            return rows
        offset += PAGE


@router.get("/ledgers/{ledger_id}/balances", response_model=Balances)
def read_balances(ledger_id: UUID, db: SupabaseDep) -> Balances:
    shared_ledger(db, ledger_id)
    members, rows, accounts, settled = parallel(
        lambda: rpc(db, "household_member_list"),
        lambda: all_rows(db, ledger_id),
        lambda: db.rest("GET", ACCOUNTS, params={"ledger_id": f"eq.{ledger_id}", "select": "id,owner_id"}),
        lambda: db.rest("GET", SETTLEMENTS, params={"ledger_id": f"eq.{ledger_id}", "select": "from_user_id,to_user_id,amount"}),
    )
    by_id: dict[str, dict[str, Any]] = {str(m["user_id"]): m for m in members}
    owners = {str(a["id"]): (str(a["owner_id"]) if a["owner_id"] else None) for a in accounts}
    moves, deposits = from_transactions(rows, owners)
    standing = standings(
        moves,
        deposits,
        [Settlement(str(s["from_user_id"]), str(s["to_user_id"]), to_money(s["amount"])) for s in settled],
        list(by_id),
    )
    net = {user: s.net for user, s in standing.items()}

    def name(user: str) -> str:
        return member_name(by_id[user]) if user in by_id else "Former member"

    cent = Decimal("0.01")
    people = [
        Person(user_id=u, name=name(u), color=by_id[u]["color"] if u in by_id else "#a8a29e", is_me=u == db.user_id,
               deposited=s.deposited.quantize(cent), paid=s.paid.quantize(cent), share=s.share.quantize(cent),
               net=s.net.quantize(cent))
        for u, s in standing.items()
    ]
    debts = [
        Debt(from_user_id=d.from_user, from_name=name(d.from_user), to_user_id=d.to_user, to_name=name(d.to_user), amount=d.amount)
        for d in simplify(net)
    ]
    return Balances(
        people=sorted(people, key=lambda p: (not p.is_me, p.name.lower())),
        debts=debts,
        unspent_deposits=sum(net.values(), Decimal("0.00")),
    )


@router.get("/ledgers/{ledger_id}/settlements", response_model=list[SettlementOut])
def list_settlements(ledger_id: UUID, db: SupabaseDep) -> Any:
    shared_ledger(db, ledger_id)
    return db.rest(
        "GET", SETTLEMENTS, params={"ledger_id": f"eq.{ledger_id}", "select": SETTLEMENT_COLUMNS, "order": "date.desc,created_at.desc", "limit": "50"}
    )


@router.post("/ledgers/{ledger_id}/settlements", response_model=SettlementOut, status_code=status.HTTP_201_CREATED)
def create_settlement(ledger_id: UUID, body: SettlementIn, db: SupabaseDep) -> Any:
    shared_ledger(db, ledger_id)
    members = {str(m["user_id"]) for m in rpc(db, "household_member_list")}
    if not {str(body.from_user_id), str(body.to_user_id)} <= members:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Both people must be in the household")
    return db.rest(
        "POST", SETTLEMENTS, params={"select": SETTLEMENT_COLUMNS}, json={**body.model_dump(mode="json"), "ledger_id": str(ledger_id)}
    )[0]


@router.delete("/settlements/{settlement_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_settlement(settlement_id: UUID, db: SupabaseDep) -> Response:
    one_or_404(db.rest("DELETE", SETTLEMENTS, params={"id": f"eq.{settlement_id}", "select": "id"}), "Settlement")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
