"""Loans against the real Supabase project: schedule, installments as a recurring payment and reminders,
rate changes, overpayments and the simulator."""

from collections.abc import Iterator
from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

TODAY = date.today()
FIRST = date(TODAY.year - 2, TODAY.month, 10)  # two years of installments already behind


@pytest.fixture
def setup(api: TestClient, tag: str) -> Iterator[dict]:
    ledger = next(b for b in api.get("/budget/ledgers").json() if not b["shared"])
    account = api.post(f"/budget/ledgers/{ledger['id']}/accounts", json={"name": f"{tag} mortgage"}).json()
    yield {"ledger": ledger["id"], "account": account["id"]}
    for loan in api.get(f"/budget/ledgers/{ledger['id']}/loans").json():
        if loan["name"].startswith(tag):
            api.delete(f"/budget/loans/{loan['id']}")
    page = api.get(f"/budget/ledgers/{ledger['id']}/transactions", params={"account_id": account["id"], "limit": 200}).json()
    for t in page["items"]:
        api.delete(f"/budget/transactions/{t['id']}")
    api.delete(f"/budget/accounts/{account['id']}")


def upcoming(api: TestClient, setup: dict, name: str) -> list[dict]:
    rows = api.get(f"/budget/ledgers/{setup['ledger']}/occurrences",
                   params={"start": str(TODAY), "end": str(TODAY + timedelta(days=120))}).json()
    return sorted((o for o in rows if o["name"] == name), key=lambda o: o["due_date"])


def test_a_mortgage_with_its_installments_rate_change_and_overpayment(api: TestClient, setup: dict, tag: str) -> None:
    name = f"{tag} mortgage"
    created = api.post(f"/budget/ledgers/{setup['ledger']}/loans", params={"today": str(TODAY)}, json={
        "name": name, "principal": "300000", "rate": "6", "first_payment": str(FIRST), "months": 360,
        "account_id": setup["account"],
    })
    assert created.status_code == 201, created.text
    loan = created.json()
    assert loan["paid_installments"] == 24 + (1 if TODAY.day >= 10 else 0)
    assert loan["next_amount"] == "1798.65" and len(loan["schedule"]) == 360

    # Installments are a recurring payment following the schedule, with a reminder in To-do.
    occurrences = upcoming(api, setup, name)
    assert occurrences[0]["due_date"] == loan["next_date"] and occurrences[0]["amount"] == "-1798.65"
    recurring = next(r for r in api.get(f"/budget/ledgers/{setup['ledger']}/recurring").json() if r["name"] == name)
    assert recurring["loan_id"] == loan["id"]
    edit = api.put(f"/budget/recurring/{recurring['id']}", json={"name": "x", "amount": "-1", "account_id": setup["account"], "starts_on": str(TODAY)})
    assert edit.status_code == 409
    tasks = api.get("/todo/tasks", params={"start": str(TODAY - timedelta(days=7)), "end": str(TODAY + timedelta(days=60))}).json()
    assert any(t["source_app"] == "budget" and name in t["title"] and "1 798,65 PLN" in t["title"] for t in tasks)

    # A higher rate from the next installment on: upcoming installments go up.
    after = api.post(f"/budget/loans/{loan['id']}/rates", params={"today": str(TODAY)},
                     json={"from_date": loan["next_date"], "rate": "7.5"}).json()
    assert Decimal(after["next_amount"]) > Decimal("1798.65") and after["current_rate"] == "7.5"
    assert upcoming(api, setup, name)[0]["amount"] == f"-{after['next_amount']}"

    # The simulator, then a real overpayment that shortens the term and is recorded as spending.
    sim = api.post(f"/budget/loans/{loan['id']}/simulate", params={"today": str(TODAY)},
                   json={"date": str(TODAY), "amount": "50000"}).json()
    assert Decimal(sim["shorten"]["saved"]) > Decimal(sim["lower"]["saved"]) > 0
    assert sim["shorten"]["next_amount"] == after["next_amount"]
    paid = api.post(f"/budget/loans/{loan['id']}/overpayments", params={"today": str(TODAY)},
                    json={"date": str(TODAY), "amount": "50000", "effect": "shorten"}).json()
    assert paid["saved"] == sim["shorten"]["saved"] and paid["end_date"] == sim["shorten"]["end_date"]
    spent = api.get(f"/budget/ledgers/{setup['ledger']}/transactions", params={"account_id": setup["account"]}).json()["items"]
    assert [(t["amount"], t["description"]) for t in spent] == [("-50000.00", f"Overpayment · {name}")]

    # Undoing the overpayment removes its spending too.
    undone = api.delete(f"/budget/loan-overpayments/{paid['overpayments'][0]['id']}", params={"today": str(TODAY)}).json()
    assert undone["saved"] == "0.00"
    assert api.get(f"/budget/ledgers/{setup['ledger']}/transactions", params={"account_id": setup["account"]}).json()["items"] == []

    # Deleting the loan removes its installments and reminders.
    assert api.delete(f"/budget/loans/{loan['id']}").status_code == 204
    assert upcoming(api, setup, name) == []
    tasks = api.get("/todo/tasks", params={"start": str(TODAY - timedelta(days=7)), "end": str(TODAY + timedelta(days=60))}).json()
    assert not any(t["source_app"] == "budget" and name in t["title"] for t in tasks)


def test_loans_are_checked(api: TestClient, setup: dict, tag: str) -> None:
    base = {"name": f"{tag} car", "principal": "40000", "rate": "9.9", "first_payment": str(TODAY), "months": 48, "account_id": setup["account"]}
    assert api.post(f"/budget/ledgers/{setup['ledger']}/loans", json={**base, "first_payment": "2026-01-30"}).status_code == 422
    assert api.post(f"/budget/ledgers/{setup['ledger']}/loans", json={**base, "principal": "0"}).status_code == 422
    income = next(c for c in api.get(f"/budget/ledgers/{setup['ledger']}/categories").json() if c["kind"] == "income")
    assert api.post(f"/budget/ledgers/{setup['ledger']}/loans", json={**base, "category_id": income["id"]}).status_code == 422
