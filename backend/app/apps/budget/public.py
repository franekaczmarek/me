"""What other apps may read from Budget: bills and expected income with their due dates.

Paying one stays Budget's own endpoint (`POST /budget/occurrences/{id}/pay`, undone with `/reopen`).
"""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Literal

from app.apps.budget.money import to_money
from app.apps.budget.recurring import OCCURRENCES
from app.apps.budget.router import LEDGERS
from app.core.supabase import Supabase, parallel


@dataclass(frozen=True)
class Bill:
    """One occurrence of a recurring bill (negative amount) or income (positive)."""

    id: str
    name: str
    due_date: date
    amount: Decimal
    currency: str
    status: Literal["planned", "paid"]
    ledger_name: str
    #: In a household budget.
    shared: bool


def read_bills(db: Supabase, start: date, end: date) -> list[Bill]:
    """Bills and income due in [start, end] in all the user's budgets, soonest first (skipped ones left out)."""
    rows, ledgers = parallel(
        lambda: db.rest(
            "GET",
            OCCURRENCES,
            params={
                "and": f"(due_date.gte.{start},due_date.lte.{end})",
                "status": "neq.skipped",
                "select": "id,ledger_id,due_date,amount,status,recurring:budget_recurring(name)",
                "order": "due_date.asc,id.asc",
            },
        ),
        lambda: db.rest("GET", LEDGERS, params={"select": "id,name,currency,household_id"}),
    )
    by_id = {ledger["id"]: ledger for ledger in ledgers}
    return [
        Bill(
            id=r["id"],
            name=r["recurring"]["name"],
            due_date=date.fromisoformat(r["due_date"]),
            amount=to_money(r["amount"]),
            currency=by_id[r["ledger_id"]]["currency"],
            status=r["status"],
            ledger_name=by_id[r["ledger_id"]]["name"],
            shared=by_id[r["ledger_id"]]["household_id"] is not None,
        )
        for r in rows
        if r["ledger_id"] in by_id
    ]
