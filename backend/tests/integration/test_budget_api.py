"""Budget API against the real Supabase project (RLS, starter data, balances, splits, transfers)."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from tests.integration.conftest import Supa


def private_ledger(api: TestClient) -> dict:
    return next(b for b in api.get("/budget/ledgers").json() if not b["shared"])


def wipe_budget(api: TestClient, ledger_id: str, tag: str) -> None:
    """Remove what a test added to a budget (its accounts and categories are named with `tag`)."""
    for account in api.get(f"/budget/ledgers/{ledger_id}/accounts").json():
        page = api.get(f"/budget/ledgers/{ledger_id}/transactions", params={"account_id": account["id"], "limit": 200}).json()
        for t in page["items"]:
            if t["description"].startswith(tag):
                api.delete(f"/budget/transactions/{t['id']}")
        if account["name"].startswith(tag):
            api.delete(f"/budget/accounts/{account['id']}")
    for category in api.get(f"/budget/ledgers/{ledger_id}/categories").json():
        if category["name"].startswith(tag):
            api.delete(f"/budget/categories/{category['id']}")


@pytest.fixture
def budget(api: TestClient, tag: str) -> Iterator[dict]:
    ledger = private_ledger(api)
    yield ledger
    wipe_budget(api, ledger["id"], tag)


def test_the_private_budget_starts_with_categories_and_an_account(api: TestClient, budget: dict) -> None:
    again = private_ledger(api)
    assert again["id"] == budget["id"]  # created once
    categories = api.get(f"/budget/ledgers/{budget['id']}/categories").json()
    by_name = {c["name"]: c for c in categories}
    assert by_name["Groceries"]["parent_id"] == by_name["Food"]["id"]
    assert by_name["Salary"]["kind"] == "income"
    accounts = api.get(f"/budget/ledgers/{budget['id']}/accounts").json()
    assert "Main account" in {a["name"] for a in accounts}


def test_balances_splits_and_transfers(api: TestClient, budget: dict, tag: str) -> None:
    lid = budget["id"]
    current = api.post(f"/budget/ledgers/{lid}/accounts", json={"name": f"{tag} current", "opening_balance": "1000"}).json()
    savings = api.post(f"/budget/ledgers/{lid}/accounts", json={"name": f"{tag} savings", "kind": "savings"}).json()
    cats = {c["name"]: c["id"] for c in api.get(f"/budget/ledgers/{lid}/categories").json()}

    shopping = api.post(
        f"/budget/ledgers/{lid}/transactions",
        json={
            "account_id": current["id"], "date": "2026-03-04", "amount": "-120,50", "description": f"{tag} market",
            "splits": [{"category_id": cats["Groceries"], "amount": "-100.50"}, {"category_id": cats["Furnishings"], "amount": "-20"}],
        },
    )
    assert shopping.status_code == 201, shopping.text
    assert [s["amount"] for s in shopping.json()["splits"]] == ["-100.50", "-20.00"]
    api.post(f"/budget/ledgers/{lid}/transactions", json={
        "account_id": current["id"], "date": "2026-03-10", "amount": "5000", "category_id": cats["Salary"],
        "description": f"{tag} salary",
    })
    api.post(f"/budget/ledgers/{lid}/transactions", json={
        "account_id": current["id"], "date": "2026-03-11", "amount": "-99", "status": "planned", "description": f"{tag} planned",
    })
    transfer = api.post(f"/budget/ledgers/{lid}/transfers", json={
        "from_account_id": current["id"], "to_account_id": savings["id"], "date": "2026-03-12", "amount": "800",
        "description": f"{tag} saving",
    })
    assert transfer.status_code == 201, transfer.text

    balances = {a["id"]: a["balance"] for a in api.get(f"/budget/ledgers/{lid}/accounts").json()}
    assert balances[current["id"]] == "5079.50"  # 1000 - 120.50 + 5000 - 800 (planned doesn't count yet)
    assert balances[savings["id"]] == "800.00"

    # The account has transactions now: archive, don't delete.
    assert api.delete(f"/budget/accounts/{current['id']}").status_code == 409

    # Deleting one side of the transfer removes both.
    assert api.delete(f"/budget/transactions/{transfer.json()['incoming']['id']}").status_code == 204
    balances = {a["id"]: a["balance"] for a in api.get(f"/budget/ledgers/{lid}/accounts").json()}
    assert (balances[current["id"]], balances[savings["id"]]) == ("5879.50", "0.00")


def test_pages_and_search(api: TestClient, budget: dict, tag: str) -> None:
    lid = budget["id"]
    account = api.post(f"/budget/ledgers/{lid}/accounts", json={"name": f"{tag} paging"}).json()
    for day in range(1, 6):
        api.post(f"/budget/ledgers/{lid}/transactions", json={
            "account_id": account["id"], "date": f"2026-02-0{day}", "amount": f"-{day}", "description": f"{tag} item {day}",
        })
    seen, before = [], None
    while True:
        params = {"account_id": account["id"], "limit": 2, **({"before": before} if before else {})}
        page = api.get(f"/budget/ledgers/{lid}/transactions", params=params).json()
        seen += [t["date"] for t in page["items"]]
        before = page["next"]
        if not before:
            break
    assert seen == [f"2026-02-0{d}" for d in range(5, 0, -1)]
    found = api.get(f"/budget/ledgers/{lid}/transactions", params={"q": f"{tag} item 3"}).json()["items"]
    assert [t["description"] for t in found] == [f"{tag} item 3"]


def test_private_budgets_stay_private(api: TestClient, api2: TestClient, budget: dict, supa2: Supa) -> None:
    assert api2.get(f"/budget/ledgers/{budget['id']}/accounts").status_code == 404
    assert supa2.rest("GET", "budget_accounts", params={"ledger_id": f"eq.{budget['id']}", "select": "id"}).json() == []
    mine = api.get(f"/budget/ledgers/{budget['id']}/accounts").json()[0]
    bad = api2.post(f"/budget/ledgers/{private_ledger(api2)['id']}/transactions", json={
        "account_id": mine["id"], "date": "2026-03-04", "amount": "-1",
    })
    assert bad.status_code == 422  # someone else's account


def test_a_household_shares_one_budget(api: TestClient, api2: TestClient, supa: Supa, supa2: Supa, tag: str) -> None:
    for client in (api, api2):
        client.post("/households/me/leave")
    assert api.post("/budget/ledgers", json={"name": "Ours"}).status_code == 409  # no household yet
    api.post("/households", json={"name": "Budget test"})
    code = api.post("/households/me/invites").json()["code"]
    api2.post("/households/join", json={"code": code})
    shared = api.post("/budget/ledgers", json={"name": f"{tag} ours"}).json()
    try:
        assert shared["shared"] is True
        assert api.post("/budget/ledgers", json={"name": "Second"}).status_code == 409
        assert shared["id"] in {b["id"] for b in api2.get("/budget/ledgers").json()}
        account = api2.get(f"/budget/ledgers/{shared['id']}/accounts").json()[0]
        paid = api2.post(f"/budget/ledgers/{shared['id']}/transactions", json={
            "account_id": account["id"], "date": "2026-03-04", "amount": "-60", "paid_by": supa2.user_id,
        })
        assert paid.status_code == 201, paid.text
        stranger = "00000000-0000-0000-0000-000000000001"
        assert api.post(f"/budget/ledgers/{shared['id']}/transactions", json={
            "account_id": account["id"], "date": "2026-03-04", "amount": "-1", "paid_by": stranger,
        }).status_code == 422
        # Leaving the household takes the shared budget away.
        api2.post("/households/me/leave")
        assert api2.get(f"/budget/ledgers/{shared['id']}/accounts").status_code == 404
        # The user's own budget can't be deleted; the shared one can.
        assert api.delete(f"/budget/ledgers/{private_ledger(api)['id']}").status_code == 409
    finally:
        assert api.delete(f"/budget/ledgers/{shared['id']}").status_code == 204
        api.post("/households/me/leave")
