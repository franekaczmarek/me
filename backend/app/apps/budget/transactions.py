"""Budget transactions: list (newest first, page by page), add/replace/delete, splits and transfers.

A transfer is two transactions (money out of one account, into another) sharing a transfer_id;
it has no category and counts as neither spending nor income.
"""

import re
import uuid
from datetime import date
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Response, status

from app.apps.budget.router import ACCOUNTS, CATEGORIES, TRANSACTIONS, people_of, read_ledger
from app.apps.budget.schemas import (
    TRANSACTION_COLUMNS,
    Ledger,
    Transaction,
    TransactionIn,
    TransactionPage,
    Transfer,
    TransferIn,
    row,
)
from app.core.supabase import Supabase, SupabaseDep, one_or_404, parallel

router = APIRouter(prefix="/budget", tags=["budget"])

SPLITS = "budget_transaction_splits"
SHARES = "budget_transaction_shares"
PAGE = 50
CURSOR = re.compile(r"^(\d{4}-\d{2}-\d{2})_([0-9a-f-]{36})$")


def search_filter(text: str) -> str | None:
    """A PostgREST filter matching description or payee; characters with a meaning there are dropped."""
    words = re.sub(r"[,()*:\"\\]", " ", text).split()
    if not words:
        return None
    pattern = "*" + "*".join(words) + "*"
    return f"or(description.ilike.{pattern},payee.ilike.{pattern})"


def parse_cursor(before: str) -> tuple[str, str]:
    match = CURSOR.match(before)
    if not match:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Bad page cursor")
    return match.group(1), match.group(2)


@router.get("/ledgers/{ledger_id}/transactions", response_model=TransactionPage)
def list_transactions(
    ledger_id: UUID,
    db: SupabaseDep,
    start: date | None = None,
    end: date | None = None,
    account_id: UUID | None = None,
    category_id: UUID | None = None,
    q: Annotated[str, Query(max_length=100)] = "",
    before: Annotated[str | None, Query(description="`next` of the previous page")] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = PAGE,
) -> TransactionPage:
    """Newest first (by date, then id), `limit` at a time; filters combine."""
    params: dict[str, str] = {
        "ledger_id": f"eq.{ledger_id}",
        "select": TRANSACTION_COLUMNS,
        "order": "date.desc,id.desc",
        "limit": str(limit + 1),  # one more tells whether there is a next page
    }
    conditions = []
    if start:
        conditions.append(f"date.gte.{start}")
    if end:
        conditions.append(f"date.lte.{end}")
    if account_id:
        params["account_id"] = f"eq.{account_id}"
    if category_id:
        params["category_id"] = f"eq.{category_id}"
    if q and (match := search_filter(q)):
        conditions.append(match)
    if before:
        day, last_id = parse_cursor(before)
        conditions.append(f"or(date.lt.{day},and(date.eq.{day},id.lt.{last_id}))")
    if conditions:
        params["and"] = f"({','.join(conditions)})"

    _, rows = parallel(lambda: read_ledger(db, ledger_id), lambda: db.rest("GET", TRANSACTIONS, params=params))
    items = [Transaction(**r) for r in rows[:limit]]
    more = len(rows) > limit
    return TransactionPage(items=items, next=f"{items[-1].date}_{items[-1].id}" if more and items else None)


def check_references(db: Supabase, ledger: Ledger, body: TransactionIn) -> None:
    """The account and categories belong to this budget, and the payer uses it."""
    category_ids = {str(c) for c in [body.category_id, *(s.category_id for s in body.splits)] if c}
    account, categories = parallel(
        lambda: db.rest("GET", ACCOUNTS, params={"id": f"eq.{body.account_id}", "ledger_id": f"eq.{ledger.id}", "select": "id"}),
        lambda: db.rest(
            "GET", CATEGORIES, params={"id": f"in.({','.join(category_ids)})", "ledger_id": f"eq.{ledger.id}", "select": "id"}
        )
        if category_ids
        else [],
    )
    if not account:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Choose an account of this budget")
    if len(categories) != len(category_ids):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Choose categories of this budget")
    if body.paid_by is None and not body.shares:
        return
    people = people_of(db, ledger)
    if body.paid_by is not None and str(body.paid_by) not in people:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Who paid must be someone who uses this budget")
    if any(str(s.user_id) not in people for s in body.shares):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Shares are for people who use this budget")


def save_splits(db: Supabase, ledger_id: UUID | str, transaction_id: UUID | str, body: TransactionIn) -> None:
    if body.splits:
        db.rest(
            "POST",
            SPLITS,
            json=[
                row(s, ledger_id=str(ledger_id), transaction_id=str(transaction_id), position=i)
                for i, s in enumerate(body.splits)
            ],
            prefer="return=minimal",
        )


def save_shares(db: Supabase, ledger_id: UUID | str, transaction_id: UUID | str, body: TransactionIn) -> None:
    if body.share_mode == "custom" and body.shares:
        db.rest(
            "POST",
            SHARES,
            json=[row(s, ledger_id=str(ledger_id), transaction_id=str(transaction_id)) for s in body.shares],
            prefer="return=minimal",
        )


def read_transaction(db: Supabase, transaction_id: UUID | str) -> Transaction:
    rows = db.rest("GET", TRANSACTIONS, params={"id": f"eq.{transaction_id}", "select": TRANSACTION_COLUMNS})
    return Transaction(**one_or_404(rows, "Transaction"))


@router.post("/ledgers/{ledger_id}/transactions", response_model=Transaction, status_code=status.HTTP_201_CREATED)
def create_transaction(ledger_id: UUID, body: TransactionIn, db: SupabaseDep) -> Transaction:
    ledger = read_ledger(db, ledger_id)
    check_references(db, ledger, body)
    created = db.rest("POST", TRANSACTIONS, params={"select": "id"}, json=body.db_row(ledger_id))[0]
    try:
        save_splits(db, ledger_id, created["id"], body)
        save_shares(db, ledger_id, created["id"], body)
    except HTTPException:
        # Don't leave a split transaction without its parts.
        db.rest("DELETE", TRANSACTIONS, params={"id": f"eq.{created['id']}"}, prefer="return=minimal")
        raise
    return read_transaction(db, created["id"])


@router.put("/transactions/{transaction_id}", response_model=Transaction)
def replace_transaction(transaction_id: UUID, body: TransactionIn, db: SupabaseDep) -> Transaction:
    current = read_transaction(db, transaction_id)
    if current.transfer_id is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This is a transfer: change it as a transfer")
    ledger = read_ledger(db, current.ledger_id)
    check_references(db, ledger, body)
    db.rest("PATCH", TRANSACTIONS, params={"id": f"eq.{transaction_id}"}, json=body.db_row(current.ledger_id), prefer="return=minimal")
    parallel(
        lambda: db.rest("DELETE", SPLITS, params={"transaction_id": f"eq.{transaction_id}"}, prefer="return=minimal"),
        lambda: db.rest("DELETE", SHARES, params={"transaction_id": f"eq.{transaction_id}"}, prefer="return=minimal"),
    )
    save_splits(db, current.ledger_id, transaction_id, body)
    save_shares(db, current.ledger_id, transaction_id, body)
    return read_transaction(db, transaction_id)


@router.delete("/transactions/{transaction_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_transaction(transaction_id: UUID, db: SupabaseDep) -> Response:
    """Deleting either side of a transfer deletes both."""
    current = one_or_404(
        db.rest("GET", TRANSACTIONS, params={"id": f"eq.{transaction_id}", "select": "id,transfer_id"}), "Transaction"
    )
    which = {"transfer_id": f"eq.{current['transfer_id']}"} if current["transfer_id"] else {"id": f"eq.{transaction_id}"}
    db.rest("DELETE", TRANSACTIONS, params=which, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- transfers -----------------------------------------------------------------------------------


def transfer_rows(ledger_id: UUID | str, transfer_id: str, body: TransferIn) -> list[dict[str, Any]]:
    common = {
        "ledger_id": str(ledger_id),
        "date": body.date.isoformat(),
        "description": body.description,
        "status": body.status,
        "transfer_id": transfer_id,
    }
    return [
        {**common, "account_id": str(body.from_account_id), "amount": f"{-body.amount:.2f}"},
        {**common, "account_id": str(body.to_account_id), "amount": f"{body.amount:.2f}"},
    ]


def check_transfer_accounts(db: Supabase, ledger_id: UUID | str, body: TransferIn) -> None:
    ids = f"in.({body.from_account_id},{body.to_account_id})"
    found = db.rest("GET", ACCOUNTS, params={"id": ids, "ledger_id": f"eq.{ledger_id}", "select": "id"})
    if len(found) != 2:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Choose two accounts of this budget")


def read_transfer(db: Supabase, transfer_id: str) -> Transfer:
    rows = db.rest("GET", TRANSACTIONS, params={"transfer_id": f"eq.{transfer_id}", "select": TRANSACTION_COLUMNS})
    sides = sorted((Transaction(**r) for r in rows), key=lambda t: t.amount)
    if len(sides) != 2:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Transfer not found")
    return Transfer(transfer_id=transfer_id, outgoing=sides[0], incoming=sides[1])


@router.post("/ledgers/{ledger_id}/transfers", response_model=Transfer, status_code=status.HTTP_201_CREATED)
def create_transfer(ledger_id: UUID, body: TransferIn, db: SupabaseDep) -> Transfer:
    parallel(lambda: read_ledger(db, ledger_id), lambda: check_transfer_accounts(db, ledger_id, body))
    transfer_id = str(uuid.uuid4())
    # Both sides in one request: saved together or not at all.
    db.rest("POST", TRANSACTIONS, json=transfer_rows(ledger_id, transfer_id, body), prefer="return=minimal")
    return read_transfer(db, transfer_id)


@router.put("/transfers/{transfer_id}", response_model=Transfer)
def replace_transfer(transfer_id: UUID, body: TransferIn, db: SupabaseDep) -> Transfer:
    current = read_transfer(db, str(transfer_id))
    ledger_id = current.outgoing.ledger_id
    check_transfer_accounts(db, ledger_id, body)
    outgoing, incoming = transfer_rows(ledger_id, str(transfer_id), body)
    parallel(
        lambda: db.rest("PATCH", TRANSACTIONS, params={"id": f"eq.{current.outgoing.id}"}, json=outgoing, prefer="return=minimal"),
        lambda: db.rest("PATCH", TRANSACTIONS, params={"id": f"eq.{current.incoming.id}"}, json=incoming, prefer="return=minimal"),
    )
    return read_transfer(db, str(transfer_id))
