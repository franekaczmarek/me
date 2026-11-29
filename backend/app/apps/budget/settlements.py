"""Settling up in a shared budget: each member's balance, the payments that even it out, and
recording those payments (settlements)."""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import BaseModel, StringConstraints, model_validator

from app.apps.budget.money import Money, to_money
from app.apps.budget.router import TRANSACTIONS, read_ledger
from app.apps.budget.schemas import Ledger
from app.apps.budget.settle import Move, Settlement, balances, simplify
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
    #: > 0: the others owe them; < 0: they owe the others.
    net: Money


class Debt(BaseModel):
    from_user_id: UUID
    from_name: str
    to_user_id: UUID
    to_name: str
    amount: Money


class Balances(BaseModel):
    people: list[Person]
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


def paid_moves(db: Supabase, ledger_id: UUID) -> list[Move]:
    """Every actual transaction someone paid personally (page by page: there can be thousands)."""
    moves: list[Move] = []
    offset = 0
    while True:
        rows = db.rest(
            "GET",
            TRANSACTIONS,
            params={
                "ledger_id": f"eq.{ledger_id}", "paid_by": "not.is.null", "status": "eq.actual", "transfer_id": "is.null",
                "select": "id,amount,paid_by,share_mode,shares:budget_transaction_shares(user_id,amount)",
                "order": "id", "limit": str(PAGE), "offset": str(offset),
            },
        )
        moves += [
            Move(to_money(r["amount"]), str(r["paid_by"]), r["share_mode"],
                 {str(s["user_id"]): to_money(s["amount"]) for s in r["shares"]})
            for r in rows
        ]
        if len(rows) < PAGE:
            return moves
        offset += PAGE


@router.get("/ledgers/{ledger_id}/balances", response_model=Balances)
def read_balances(ledger_id: UUID, db: SupabaseDep) -> Balances:
    shared_ledger(db, ledger_id)
    members, moves, settled = parallel(
        lambda: rpc(db, "household_member_list"),
        lambda: paid_moves(db, ledger_id),
        lambda: db.rest("GET", SETTLEMENTS, params={"ledger_id": f"eq.{ledger_id}", "select": "from_user_id,to_user_id,amount"}),
    )
    by_id: dict[str, dict[str, Any]] = {str(m["user_id"]): m for m in members}
    net = balances(
        moves,
        [Settlement(str(s["from_user_id"]), str(s["to_user_id"]), to_money(s["amount"])) for s in settled],
        list(by_id),
    )

    def name(user: str) -> str:
        return member_name(by_id[user]) if user in by_id else "Former member"

    people = [
        Person(user_id=u, name=name(u), color=by_id[u]["color"] if u in by_id else "#a8a29e", is_me=u == db.user_id,
               net=v.quantize(Decimal("0.01")))
        for u, v in net.items()
    ]
    debts = [
        Debt(from_user_id=d.from_user, from_name=name(d.from_user), to_user_id=d.to_user, to_name=name(d.to_user), amount=d.amount)
        for d in simplify(net)
    ]
    return Balances(people=sorted(people, key=lambda p: (not p.is_me, p.name.lower())), debts=debts)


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
