import json
from datetime import date

import httpx
import pytest
from fastapi.testclient import TestClient

from app.apps.budget import recurring
from app.apps.budget.recurring import RecurringIn, money_text, reminder, sync_ledger, with_next
from app.apps.budget.schemas import Ledger
from app.core.supabase import Supabase
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

ME = "11111111-1111-1111-1111-111111111111"
LEDGER = "44444444-4444-4444-4444-444444444444"
ACCOUNT = "55555555-5555-5555-5555-555555555555"
REC = "66666666-6666-6666-6666-666666666666"
OCC = "77777777-7777-7777-7777-777777777777"
TX = "99999999-9999-9999-9999-999999999999"
TODAY = date(2026, 3, 4)

LEDGER_ROW = {"id": LEDGER, "name": "My budget", "currency": "PLN", "household_id": None, "owner_id": ME}
REC_ROW = {
    "id": REC, "ledger_id": LEDGER, "name": "Rent", "amount": -2500, "account_id": ACCOUNT, "category_id": None, "payee": "",
    "frequency": "monthly", "every": 1, "starts_on": "2026-01-10", "ends_on": None, "create_task": True, "lead_days": 3,
    "assignee_id": None, "active": True,
}
OCC_ROW = {"id": OCC, "ledger_id": LEDGER, "recurring_id": REC, "due_date": "2026-03-10", "amount": -2500, "status": "planned",
           "transaction_id": None, "task_id": None, "paid_at": None}


@pytest.fixture(autouse=True)
def calls_in_order(monkeypatch: pytest.MonkeyPatch) -> None:
    """The fake answers in call order, so parallel calls run one after another here."""
    from app.core import supabase

    monkeypatch.setattr(supabase, "PARALLEL", False)


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token(user_id=ME)}"
    return client


def db_for(fake: FakeSupabase) -> Supabase:
    return Supabase(httpx.Client(base_url="https://db.test", transport=httpx.MockTransport(fake.handle)), "t", ME)


def test_bills_get_reminders_and_income_doesnt_by_default() -> None:
    base = {"name": "x", "account_id": ACCOUNT, "starts_on": "2026-01-10"}
    assert RecurringIn(**base, amount="-2500").create_task is True
    assert RecurringIn(**base, amount="8450").create_task is False
    assert RecurringIn(**base, amount="8450", create_task=True).create_task is True
    with pytest.raises(ValueError):
        RecurringIn(**base, amount="-1", ends_on="2025-01-01")


def test_reminder_is_planned_lead_days_before_the_due_date() -> None:
    ledger = Ledger(**{**LEDGER_ROW, "household_id": "33333333-3333-3333-3333-333333333333"})
    task = reminder(REC_ROW, date(2026, 3, 10), "-2500.00", ledger)
    assert (task.title, task.planned_date, task.deadline, task.priority) == (
        "Pay Rent · 2 500,00 PLN", date(2026, 3, 7), date(2026, 3, 10), "high",
    )
    assert str(task.household_id) == "33333333-3333-3333-3333-333333333333"  # a shared budget's reminder is shared
    assert reminder(REC_ROW, date(2026, 3, 10), "8450", ledger).title == "Check Rent · 8 450,00 PLN"
    assert money_text("-0.5", "PLN") == "0,50 PLN"


def test_next_due_and_overdue_count() -> None:
    occurrences = [
        {"recurring_id": REC, "due_date": "2026-02-10", "status": "planned"},
        {"recurring_id": REC, "due_date": "2026-04-10", "status": "planned"},
        {"recurring_id": REC, "due_date": "2026-03-10", "status": "planned"},
    ]
    [item] = with_next([REC_ROW], occurrences, TODAY)
    assert (item.next_due, item.overdue) == (date(2026, 3, 10), 1)


def test_sync_adds_missing_occurrences_and_reminders_for_the_next_weeks() -> None:
    fake = FakeSupabase()
    fake.reply(200, [REC_ROW])
    fake.reply(200, [{**OCC_ROW, "task_id": "already"}])  # March exists with its reminder

    def created(request: httpx.Request) -> httpx.Response:
        rows = json.loads(request.content)
        return httpx.Response(201, json=[{**r, "id": f"occ-{r['due_date']}", "status": "planned", "transaction_id": None,
                                          "task_id": None, "paid_at": None} for r in rows])

    fake.reply_with(created)
    fake.reply(201, [{"id": "task-apr", "source_ref": "occ-2026-04-10"}])
    fake.reply(201)
    sync_ledger(db_for(fake), Ledger(**LEDGER_ROW), TODAY)

    inserted = json.loads(fake.requests[2].content)
    assert inserted[0]["due_date"] == "2026-04-10" and inserted[-1]["due_date"] == "2027-03-10"  # 400 days ahead
    assert fake.requests[2].url.params["on_conflict"] == "recurring_id,due_date"
    tasks = json.loads(fake.requests[3].content)
    assert [t["source_ref"] for t in tasks] == ["occ-2026-04-10"]  # only within 45 days, and not March again
    assert (tasks[0]["planned_date"], tasks[0]["deadline"], tasks[0]["source_app"]) == ("2026-04-07", "2026-04-10", "budget")
    links = json.loads(fake.requests[4].content)
    assert links == [{**{k: links[0][k] for k in ("id", "ledger_id", "recurring_id", "due_date", "amount", "status")}, "task_id": "task-apr"}]


def test_sync_writes_nothing_when_up_to_date() -> None:
    fake = FakeSupabase()
    fake.reply(200, [{**REC_ROW, "ends_on": "2026-03-10"}])
    fake.reply(200, [{**OCC_ROW, "task_id": "t"}])
    sync_ledger(db_for(fake), Ledger(**LEDGER_ROW), TODAY)
    assert [r.method for r in fake.requests] == ["GET", "GET"]


def with_recurring(row: dict) -> dict:
    return {**row, "recurring": REC_ROW}


def test_pay_records_a_transaction_and_ticks_the_reminder_off(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [with_recurring(OCC_ROW)])
    fake_db.reply(201, [{"id": TX}])
    fake_db.reply(200, [with_recurring({**OCC_ROW, "status": "paid", "transaction_id": TX})])
    fake_db.reply(204)
    body = api.post(f"/budget/occurrences/{OCC}/pay", json={"date": "2026-03-09"}).json()
    assert (body["status"], body["transaction_id"], body["name"]) == ("paid", TX, "Rent")
    transaction = json.loads(fake_db.requests[1].content)
    assert (transaction["amount"], transaction["date"], transaction["description"], transaction["status"]) == (
        "-2500", "2026-03-09", "Rent", "actual",
    )
    done = fake_db.requests[3]
    assert (done.url.params["source_app"], done.url.params["source_ref"], json.loads(done.content)["status"]) == (
        "eq.budget", f"eq.{OCC}", "done",
    )


def test_pay_checks_state_and_sign(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [with_recurring({**OCC_ROW, "status": "paid"})])
    assert api.post(f"/budget/occurrences/{OCC}/pay", json={}).status_code == 409
    fake_db.reply(200, [with_recurring(OCC_ROW)])
    assert api.post(f"/budget/occurrences/{OCC}/pay", json={"amount": "2500"}).status_code == 422


def test_skip_removes_the_reminder(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [with_recurring(OCC_ROW)])
    fake_db.reply(204)
    fake_db.reply(200, [with_recurring({**OCC_ROW, "status": "skipped"})])
    assert api.post(f"/budget/occurrences/{OCC}/skip").json()["status"] == "skipped"
    assert (fake_db.requests[1].method, fake_db.requests[1].url.params["status"]) == ("DELETE", "neq.done")


def test_reopen_a_payment_removes_its_transaction(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [with_recurring({**OCC_ROW, "status": "paid", "transaction_id": TX})])
    fake_db.reply(204)
    fake_db.reply(200, [with_recurring(OCC_ROW)])
    fake_db.reply(204)
    assert api.post(f"/budget/occurrences/{OCC}/reopen").json()["status"] == "planned"
    assert (fake_db.requests[1].method, fake_db.requests[1].url.params["id"]) == ("DELETE", f"eq.{TX}")
    assert json.loads(fake_db.requests[3].content)["status"] == "open"


def test_ticking_the_reminder_off_in_todo_pays_the_bill() -> None:
    fake = FakeSupabase()
    fake.reply(200, [with_recurring(OCC_ROW)])
    fake.reply(201, [{"id": TX}])
    fake.reply(200, [with_recurring({**OCC_ROW, "status": "paid"})])
    task = {"source_app": "budget", "source_ref": OCC, "completed_at": "2026-03-08T12:00:00+00:00"}
    recurring.on_task_completed(db_for(fake), task=task)
    assert json.loads(fake.requests[1].content)["date"] == "2026-03-08"
    # Other apps' tasks and already paid bills are left alone.
    other = FakeSupabase()
    recurring.on_task_completed(db_for(other), task={"source_app": "mail", "source_ref": "x"})
    assert other.requests == []


def test_reopening_the_reminder_undoes_the_payment() -> None:
    fake = FakeSupabase()
    fake.reply(200, [with_recurring({**OCC_ROW, "status": "paid", "transaction_id": TX})])
    fake.reply(204)
    fake.reply(200, [with_recurring(OCC_ROW)])
    recurring.on_task_reopened(db_for(fake), task={"source_app": "budget", "source_ref": OCC})
    assert fake.requests[1].method == "DELETE"


def test_the_feed_sync_runs_once_a_day_per_user(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []
    monkeypatch.setattr(recurring, "sync_ledger", lambda db, ledger, today: calls.append(str(ledger.id)))
    monkeypatch.setattr(recurring, "_synced", {})
    fake = FakeSupabase()
    fake.reply(200, [LEDGER_ROW])
    recurring.on_feed_sync(db_for(fake), today=TODAY)
    recurring.on_feed_sync(db_for(fake), today=TODAY)
    assert calls == [LEDGER]


def test_create_validates_the_account(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [])
    body = {"name": "Rent", "amount": "-2500", "account_id": ACCOUNT, "starts_on": "2026-01-10"}
    assert api.post(f"/budget/ledgers/{LEDGER}/recurring", json=body).status_code == 422


def test_a_loans_occurrences_take_their_amounts_from_its_schedule() -> None:
    fake = FakeSupabase()
    loan = {**REC_ROW, "loan_id": "loan-1", "create_task": False, "ends_on": "2026-05-10",
            "schedule": {"2026-04-10": "-1812.40", "2026-05-10": "-1810.02"}}
    fake.reply(200, [loan])
    fake.reply(200, [{**OCC_ROW, "task_id": None}])
    fake.reply(201, [])
    sync_ledger(db_for(fake), Ledger(**LEDGER_ROW), TODAY)
    inserted = json.loads(fake.requests[2].content)
    assert [(r["due_date"], r["amount"]) for r in inserted] == [("2026-04-10", "-1812.40"), ("2026-05-10", "-1810.02")]
    assert fake.requests[0].url.params["select"].endswith(",schedule")


def test_a_loans_installments_are_changed_under_loans(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"ledger_id": LEDGER, "loan_id": "loan-1"}])
    body = {"name": "x", "amount": "-1", "account_id": ACCOUNT, "starts_on": "2026-03-10"}
    response = api.put(f"/budget/recurring/{REC}", json=body)
    assert (response.status_code, response.json()["detail"]) == (409, "These are a loan's installments: change them under Loans")
    fake_db.reply(200, [{"id": REC, "loan_id": "loan-1"}])
    assert api.delete(f"/budget/recurring/{REC}").status_code == 409


def test_the_launcher_glance_line() -> None:
    from app.apps.budget.recurring import glance_line

    assert glance_line([], {}, TODAY) == "No bills due this week"
    bills = [{"ledger_id": LEDGER, "due_date": "2026-03-01", "amount": "-150.00"},
             {"ledger_id": LEDGER, "due_date": "2026-03-08", "amount": "-2500"}]
    assert glance_line(bills, {LEDGER: "PLN"}, TODAY) == "1 bill overdue, 1 due this week · 2 650,00 PLN"
    assert glance_line(bills[1:], {LEDGER: "PLN"}, TODAY) == "1 bill due this week · 2 500,00 PLN"


def test_glance_reads_unpaid_bills_of_the_next_week(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"ledger_id": LEDGER, "due_date": "2026-03-06", "amount": "-99.99"}])
    fake_db.reply(200, [{"id": LEDGER, "currency": "PLN"}])
    assert api.get("/budget/glance", params={"today": "2026-03-04"}).json() == {"line": "1 bill due this week · 99,99 PLN"}
    params = fake_db.requests[0].url.params
    assert (params["status"], params["amount"], params["due_date"]) == ("eq.planned", "lt.0", "lte.2026-03-11")
