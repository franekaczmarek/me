"""Linking imported rows to what the budget already knows (pure matching + loaders).

- Own transfers: a row whose opposite amount is already in another account of the budget within a
  few days (not yet part of a two-sided transfer) is the other side of the same transfer.
- Bills: a row paying (or receiving) an unpaid recurring occurrence of the same account: same
  direction, amount within 10 %, from 10 days before to 5 days after the due date.
Each existing transaction or occurrence is matched at most once; the closest date wins.
"""

from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from pydantic import BaseModel

from app.apps.budget.money import to_money

TRANSFER_DAYS = 3
BILL_EARLY_DAYS = 10
BILL_LATE_DAYS = 5
BILL_TOLERANCE = Decimal("0.10")


class TransferMatch(BaseModel):
    transaction_id: str
    account_id: str
    account_name: str
    date: date
    #: The other side's transfer group (a one-sided transfer waiting for this side), if any.
    transfer_id: str | None = None


class BillMatch(BaseModel):
    occurrence_id: str
    name: str
    due_date: date
    amount: str
    category_id: str | None = None


@dataclass(frozen=True)
class Row:
    index: int
    date: date
    amount: Decimal


def match_transfers(rows: list[Row], candidates: list[dict[str, Any]], names: dict[str, str]) -> dict[int, TransferMatch]:
    """candidates: transactions of the budget's other accounts (id, account_id, date, amount, transfer_id),
    only those not already in a two-sided transfer."""
    used: set[str] = set()
    result: dict[int, TransferMatch] = {}
    for row in rows:
        best: tuple[int, dict[str, Any]] | None = None
        for c in candidates:
            if c["id"] in used or to_money(c["amount"]) != -row.amount:
                continue
            gap = abs((date.fromisoformat(str(c["date"])) - row.date).days)
            if gap <= TRANSFER_DAYS and (best is None or gap < best[0]):
                best = (gap, c)
        if best:
            c = best[1]
            used.add(c["id"])
            result[row.index] = TransferMatch(
                transaction_id=c["id"], account_id=c["account_id"], account_name=names.get(c["account_id"], ""),
                date=date.fromisoformat(str(c["date"])), transfer_id=c.get("transfer_id"),
            )
    return result


def lonely(candidates: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Leaves out transactions already in a two-sided transfer (both sides share a transfer_id)."""
    counts: dict[str, int] = {}
    for c in candidates:
        if c.get("transfer_id"):
            counts[c["transfer_id"]] = counts.get(c["transfer_id"], 0) + 1
    return [c for c in candidates if not c.get("transfer_id") or counts[c["transfer_id"]] == 1]


def match_bills(rows: list[Row], occurrences: list[dict[str, Any]]) -> dict[int, BillMatch]:
    """occurrences: unpaid ones of the import's account (id, due_date, amount, recurring{name, category_id})."""
    used: set[str] = set()
    result: dict[int, BillMatch] = {}
    for row in sorted(rows, key=lambda r: r.date):
        best: tuple[tuple[int, Decimal], dict[str, Any]] | None = None
        for o in occurrences:
            expected = to_money(o["amount"])
            if o["id"] in used or (expected > 0) != (row.amount > 0):
                continue
            if abs(row.amount - expected) > abs(expected) * BILL_TOLERANCE:
                continue
            due = date.fromisoformat(str(o["due_date"]))
            if not (due - timedelta(days=BILL_EARLY_DAYS) <= row.date <= due + timedelta(days=BILL_LATE_DAYS)):
                continue
            score = (abs((row.date - due).days), abs(row.amount - expected))
            if best is None or score < best[0]:
                best = (score, o)
        if best:
            o = best[1]
            used.add(o["id"])
            recurring = o.get("recurring") or {}
            result[row.index] = BillMatch(
                occurrence_id=o["id"], name=recurring.get("name", ""), due_date=date.fromisoformat(str(o["due_date"])),
                amount=f"{to_money(o['amount']):.2f}", category_id=recurring.get("category_id"),
            )
    return result
