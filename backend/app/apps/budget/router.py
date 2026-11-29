"""Budget API: budgets (ledgers), accounts with balances, categories.

Every budget table is protected by RLS (the owner of a private budget, or the members of the household
for a shared one); reading the ledger alongside a request turns "not yours" into a 404.
"""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status

from app.apps.budget.schemas import (
    ACCOUNT_COLUMNS,
    CATEGORY_COLUMNS,
    LEDGER_COLUMNS,
    Account,
    AccountIn,
    AccountUpdate,
    Category,
    CategoryIn,
    CategoryUpdate,
    Ledger,
    LedgerIn,
    LedgerUpdate,
    row,
)
from app.core.supabase import Supabase, SupabaseDep, one_or_404, parallel
from app.ecosystem.households import rpc

router = APIRouter(prefix="/budget", tags=["budget"])

LEDGERS = "budget_ledgers"
ACCOUNTS = "budget_accounts"
CATEGORIES = "budget_categories"
TRANSACTIONS = "budget_transactions"


def read_ledger(db: Supabase, ledger_id: UUID | str) -> Ledger:
    return Ledger(**one_or_404(db.rest("GET", LEDGERS, params={"id": f"eq.{ledger_id}", "select": LEDGER_COLUMNS}), "Budget"))


def people_of(db: Supabase, ledger: Ledger) -> set[str]:
    """Who can pay or own an account in this budget: the household's members, or just the owner."""
    if ledger.household_id is None:
        return {str(ledger.owner_id)}
    return {str(m["user_id"]) for m in rpc(db, "household_member_list")}


def check_person(db: Supabase, ledger: Ledger, user_id: UUID | None, what: str) -> None:
    if user_id is not None and str(user_id) not in people_of(db, ledger):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{what} must be someone who uses this budget")


# --- budgets -------------------------------------------------------------------------------------


@router.get("/ledgers", response_model=list[Ledger])
def list_ledgers(db: SupabaseDep) -> Any:
    """The user's budgets: their private one (created on first visit) first, then the household's."""
    rpc(db, "budget_ensure_private_ledger")
    rows = db.rest("GET", LEDGERS, params={"select": LEDGER_COLUMNS, "order": "created_at.asc"})
    return sorted((Ledger(**r) for r in rows), key=lambda ledger: ledger.shared)


@router.post("/ledgers", response_model=Ledger, status_code=status.HTTP_201_CREATED)
def create_shared_ledger(body: LedgerIn, db: SupabaseDep) -> Ledger:
    """The household's shared budget (one per household), with starter categories."""
    ledger_id = rpc(db, "budget_create_shared_ledger", p_name=body.name)
    return read_ledger(db, ledger_id)


@router.patch("/ledgers/{ledger_id}", response_model=Ledger)
def rename_ledger(ledger_id: UUID, body: LedgerUpdate, db: SupabaseDep) -> Any:
    rows = db.rest("PATCH", LEDGERS, params={"id": f"eq.{ledger_id}", "select": LEDGER_COLUMNS}, json=row(body))
    return Ledger(**one_or_404(rows, "Budget"))


@router.delete("/ledgers/{ledger_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_ledger(ledger_id: UUID, db: SupabaseDep) -> Response:
    """Deletes a budget with everything in it: a shared one, or an extra private one (from a former
    household). The user's first private budget stays."""
    ledger = read_ledger(db, ledger_id)
    if not ledger.shared:
        first = rpc(db, "budget_ensure_private_ledger")
        if str(first) == str(ledger.id):
            raise HTTPException(status.HTTP_409_CONFLICT, "Your own budget can't be deleted")
    db.rest("DELETE", LEDGERS, params={"id": f"eq.{ledger_id}"}, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- accounts ------------------------------------------------------------------------------------


def with_balances(accounts: list[dict[str, Any]], balances: list[dict[str, Any]]) -> list[Account]:
    by_id = {str(b["account_id"]): b["balance"] for b in balances}
    return [Account(**a, balance=by_id.get(str(a["id"]), a["opening_balance"])) for a in accounts]


@router.get("/ledgers/{ledger_id}/accounts", response_model=list[Account])
def list_accounts(ledger_id: UUID, db: SupabaseDep) -> list[Account]:
    _, accounts, balances = parallel(
        lambda: read_ledger(db, ledger_id),
        lambda: db.rest(
            "GET", ACCOUNTS, params={"ledger_id": f"eq.{ledger_id}", "select": ACCOUNT_COLUMNS, "order": "position,name"}
        ),
        lambda: rpc(db, "budget_account_balances", p_ledger=str(ledger_id)),
    )
    return with_balances(accounts, balances)


@router.post("/ledgers/{ledger_id}/accounts", response_model=Account, status_code=status.HTTP_201_CREATED)
def create_account(ledger_id: UUID, body: AccountIn, db: SupabaseDep) -> Account:
    ledger = read_ledger(db, ledger_id)
    check_person(db, ledger, body.owner_id, "The account owner")
    created = db.rest("POST", ACCOUNTS, params={"select": ACCOUNT_COLUMNS}, json=row(body, ledger_id=str(ledger_id)))[0]
    return Account(**created, balance=created["opening_balance"])


@router.patch("/accounts/{account_id}", response_model=Account)
def update_account(account_id: UUID, body: AccountUpdate, db: SupabaseDep) -> Account:
    changes = body.model_dump(mode="json", exclude_unset=True)
    if "owner_id" in changes and body.owner_id is not None:
        current = one_or_404(db.rest("GET", ACCOUNTS, params={"id": f"eq.{account_id}", "select": "ledger_id"}), "Account")
        check_person(db, read_ledger(db, current["ledger_id"]), body.owner_id, "The account owner")
    updated = one_or_404(
        db.rest("PATCH", ACCOUNTS, params={"id": f"eq.{account_id}", "select": ACCOUNT_COLUMNS}, json=changes), "Account"
    )
    balances = rpc(db, "budget_account_balances", p_ledger=str(updated["ledger_id"]))
    return with_balances([updated], balances)[0]


@router.delete("/accounts/{account_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(account_id: UUID, db: SupabaseDep) -> Response:
    """Only an account without transactions; others are archived instead (keeps the history)."""
    account, used = parallel(
        lambda: db.rest("GET", ACCOUNTS, params={"id": f"eq.{account_id}", "select": "id"}),
        lambda: db.rest("GET", TRANSACTIONS, params={"account_id": f"eq.{account_id}", "select": "id", "limit": "1"}),
    )
    one_or_404(account, "Account")
    if used:
        raise HTTPException(status.HTTP_409_CONFLICT, "This account has transactions: archive it instead")
    db.rest("DELETE", ACCOUNTS, params={"id": f"eq.{account_id}"}, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- categories ----------------------------------------------------------------------------------


@router.get("/ledgers/{ledger_id}/categories", response_model=list[Category])
def list_categories(ledger_id: UUID, db: SupabaseDep) -> Any:
    _, rows = parallel(
        lambda: read_ledger(db, ledger_id),
        lambda: db.rest(
            "GET",
            CATEGORIES,
            params={"ledger_id": f"eq.{ledger_id}", "select": CATEGORY_COLUMNS, "order": "kind.asc,position.asc,name.asc"},
        ),
    )
    return rows


@router.post("/ledgers/{ledger_id}/categories", response_model=Category, status_code=status.HTTP_201_CREATED)
def create_category(ledger_id: UUID, body: CategoryIn, db: SupabaseDep) -> Any:
    ledger = read_ledger(db, ledger_id)
    if body.parent_id is not None:
        parent = one_or_404(
            db.rest(
                "GET",
                CATEGORIES,
                params={"id": f"eq.{body.parent_id}", "ledger_id": f"eq.{ledger.id}", "select": "parent_id,kind"},
            ),
            "Parent category",
        )
        if parent["parent_id"] is not None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Categories have two levels: pick a top-level parent")
        if parent["kind"] != body.kind:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "A subcategory has the same kind as its parent")
    return db.rest("POST", CATEGORIES, params={"select": CATEGORY_COLUMNS}, json=row(body, ledger_id=str(ledger_id)))[0]


@router.patch("/categories/{category_id}", response_model=Category)
def update_category(category_id: UUID, body: CategoryUpdate, db: SupabaseDep) -> Any:
    changes = body.model_dump(mode="json", exclude_unset=True)
    rows = db.rest("PATCH", CATEGORIES, params={"id": f"eq.{category_id}", "select": CATEGORY_COLUMNS}, json=changes)
    return one_or_404(rows, "Category")


@router.delete("/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_category(category_id: UUID, db: SupabaseDep) -> Response:
    """Deletes it with its subcategories; their transactions become uncategorized."""
    one_or_404(db.rest("DELETE", CATEGORIES, params={"id": f"eq.{category_id}", "select": "id"}), "Category")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
