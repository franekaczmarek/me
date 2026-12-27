"""Recurring bills against the real Supabase project: occurrences, reminders in To-do, paying both ways."""

from collections.abc import Iterator
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

TODAY = date.today()


@pytest.fixture
def setup(api: TestClient, tag: str) -> Iterator[dict]:
    ledger = next(b for b in api.get("/budget/ledgers").json() if not b["shared"])
    account = api.post(f"/budget/ledgers/{ledger['id']}/accounts", json={"name": f"{tag} bills", "opening_balance": "3000"}).json()
    yield {"ledger": ledger["id"], "account": account["id"]}
    for item in api.get(f"/budget/ledgers/{ledger['id']}/recurring").json():
        if item["name"].startswith(tag):
            api.delete(f"/budget/recurring/{item['id']}")
    page = api.get(f"/budget/ledgers/{ledger['id']}/transactions", params={"account_id": account["id"], "limit": 200}).json()
    for t in page["items"]:
        api.delete(f"/budget/transactions/{t['id']}")
    api.delete(f"/budget/accounts/{account['id']}")


def reminders(api: TestClient, tag: str) -> list[dict]:
    end = TODAY + timedelta(days=60)
    tasks = api.get("/todo/tasks", params={"start": str(TODAY - timedelta(days=7)), "end": str(end)}).json()
    return [t for t in tasks if t["source_app"] == "budget" and tag in t["title"]]


def balance(api: TestClient, setup: dict) -> str:
    accounts = api.get(f"/budget/ledgers/{setup['ledger']}/accounts").json()
    return next(a["balance"] for a in accounts if a["id"] == setup["account"])


def test_a_bill_becomes_a_reminder_and_ticking_it_off_pays_it(api: TestClient, setup: dict, tag: str) -> None:
    due = TODAY + timedelta(days=5)
    created = api.post(
        f"/budget/ledgers/{setup['ledger']}/recurring",
        params={"today": str(TODAY)},
        json={"name": f"{tag} rent", "amount": "-2500", "account_id": setup["account"], "starts_on": str(due), "lead_days": 2},
    )
    assert created.status_code == 201, created.text
    assert created.json()["create_task"] is True

    occurrences = api.get(
        f"/budget/ledgers/{setup['ledger']}/occurrences", params={"start": str(TODAY), "end": str(TODAY + timedelta(days=70))}
    ).json()
    mine = [o for o in occurrences if o["name"] == f"{tag} rent"]
    assert mine[0]["due_date"] == str(due) and len(mine) >= 2  # this month's and the next ones
    found = reminders(api, tag)
    assert len(found) == 2  # this month's and next month's (due within 45 days)
    task = next(t for t in found if t["deadline"] == str(due))
    assert task["title"] == f"Pay {tag} rent · 2 500,00 PLN"
    assert (task["planned_date"], task["deadline"]) == (str(due - timedelta(days=2)), str(due))

    # Ticking the reminder off in To-do pays the bill…
    api.post(f"/todo/tasks/{task['id']}/complete", json={"today": str(TODAY)})
    first = next(o for o in api.get(f"/budget/ledgers/{setup['ledger']}/occurrences",
                                    params={"start": str(TODAY), "end": str(due)}).json() if o["name"] == f"{tag} rent")
    assert (first["status"], first["transaction_id"] is not None) == ("paid", True)
    assert balance(api, setup) == "500.00"

    # …and reopening it takes the payment back.
    api.post(f"/todo/tasks/{task['id']}/reopen")
    assert balance(api, setup) == "3000.00"

    # Paying in Budget ticks the reminder off.
    paid = api.post(f"/budget/occurrences/{first['id']}/pay", json={"date": str(TODAY)}).json()
    assert paid["status"] == "paid"
    assert next(t for t in reminders(api, tag) if t["id"] == task["id"])["status"] == "done"
    assert balance(api, setup) == "500.00"
    undone = api.post(f"/budget/occurrences/{first['id']}/reopen").json()
    assert undone["status"] == "planned"
    assert next(t for t in reminders(api, tag) if t["id"] == task["id"])["status"] == "open"


def test_skipping_and_changing_a_bill_update_the_reminders(api: TestClient, setup: dict, tag: str) -> None:
    due = TODAY + timedelta(days=3)
    body = {"name": f"{tag} gym", "amount": "-120", "account_id": setup["account"], "starts_on": str(due),
            "frequency": "weekly", "lead_days": 0}
    item = api.post(f"/budget/ledgers/{setup['ledger']}/recurring", params={"today": str(TODAY)}, json=body).json()
    weekly = reminders(api, tag)
    assert len(weekly) >= 6  # every week within the next 45 days

    first = min(weekly, key=lambda t: t["deadline"])
    occurrence = first["source_ref"]
    assert api.post(f"/budget/occurrences/{occurrence}/skip").json()["status"] == "skipped"
    assert occurrence not in {t["source_ref"] for t in reminders(api, tag)}

    changed = api.put(f"/budget/recurring/{item['id']}", params={"today": str(TODAY)}, json={**body, "amount": "-150"})
    assert changed.status_code == 200, changed.text
    titles = {t["title"] for t in reminders(api, tag)}
    assert titles == {f"Pay {tag} gym · 150,00 PLN"}

    listed = next(r for r in api.get(f"/budget/ledgers/{setup['ledger']}/recurring", params={"today": str(TODAY)}).json()
                  if r["id"] == item["id"])
    assert listed["next_due"] is not None

    assert api.delete(f"/budget/recurring/{item['id']}").status_code == 204
    assert reminders(api, tag) == []


def test_income_has_no_reminder_by_default(api: TestClient, setup: dict, tag: str) -> None:
    api.post(f"/budget/ledgers/{setup['ledger']}/recurring", params={"today": str(TODAY)}, json={
        "name": f"{tag} salary", "amount": "8450", "account_id": setup["account"], "starts_on": str(TODAY + timedelta(days=2)),
    })
    assert reminders(api, tag) == []


def test_the_calendar_shows_bills_far_ahead_and_follows_payments(api: TestClient, setup: dict, tag: str) -> None:
    due = TODAY + timedelta(days=100)  # too far for a reminder
    api.post(f"/budget/ledgers/{setup['ledger']}/recurring", params={"today": str(TODAY)}, json={
        "name": f"{tag} rent", "amount": "-2500", "account_id": setup["account"], "starts_on": str(due),
    })

    def bill() -> dict:
        found = api.get("/calendar/bills", params={"start": str(due), "end": str(due)}).json()
        return next(b for b in found if b["name"] == f"{tag} rent")

    assert (bill()["amount"], bill()["status"], bill()["shared"]) == ("-2500.00", "planned", False)
    assert api.post(f"/budget/occurrences/{bill()['id']}/pay", json={"date": str(TODAY)}).status_code == 200
    assert bill()["status"] == "paid"
    api.post(f"/budget/occurrences/{bill()['id']}/reopen", params={"today": str(TODAY)})
    assert bill()["status"] == "planned"
