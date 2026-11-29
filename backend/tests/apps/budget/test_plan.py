import json
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from app.apps.budget.plan import build_summary
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

ME = "11111111-1111-1111-1111-111111111111"
LEDGER = "44444444-4444-4444-4444-444444444444"
LEDGER_ROW = {"id": LEDGER, "name": "My budget", "currency": "PLN", "household_id": None, "owner_id": ME}


def cat(cid: str, name: str, kind: str = "expense", parent: str | None = None, **extra) -> dict:
    return {"id": cid, "ledger_id": LEDGER, "parent_id": parent, "name": name, "kind": kind, "color": "#4cc9a0",
            "archived": False, "position": extra.pop("position", 0), **extra}


CATEGORIES = [
    cat("00000000-0000-0000-0000-000000000001", "Home", position=0), cat("00000000-0000-0000-0000-000000000002", "Rent", parent="00000000-0000-0000-0000-000000000001"),
    cat("00000000-0000-0000-0000-000000000003", "Food", position=1), cat("00000000-0000-0000-0000-000000000004", "Groceries", parent="00000000-0000-0000-0000-000000000003"),
    cat("00000000-0000-0000-0000-000000000005", "Old stuff", position=2, archived=True),
    cat("00000000-0000-0000-0000-000000000006", "Salary", "income"),
]


def test_lines_roll_up_to_top_level_and_net_refunds() -> None:
    summary = build_summary(
        "2026-03",
        CATEGORIES,
        plans=[{"category_id": "00000000-0000-0000-0000-000000000003", "amount": 1200}, {"category_id": "00000000-0000-0000-0000-000000000006", "amount": "8450"}],
        totals=[
            {"category_id": "00000000-0000-0000-0000-000000000003", "income": "20.00", "spending": "800.50"},  # a refund lowers spending
            {"category_id": "00000000-0000-0000-0000-000000000006", "income": 8450, "spending": 0},
            {"category_id": None, "income": 0, "spending": "15.99"},
        ],
        upcoming=[{"amount": "-2500", "category_id": "00000000-0000-0000-0000-000000000002"}, {"amount": "-40", "category_id": None}],
    )
    lines = {line.name: line for line in summary.lines}
    assert list(lines) == ["Home", "Food", "Salary"]  # spending first by position; unused archived hidden
    assert (lines["Food"].planned, lines["Food"].actual, lines["Food"].upcoming) == (Decimal("1200.00"), Decimal("780.50"), 0)
    assert (lines["Home"].planned, lines["Home"].actual, lines["Home"].upcoming) == (None, 0, Decimal("2500.00"))
    t = summary.totals
    assert (t.spending_planned, t.spending_actual, t.spending_upcoming) == (Decimal("1200.00"), Decimal("796.49"), Decimal("2540.00"))
    assert (t.income_planned, t.income_actual, t.income_upcoming) == (Decimal("8450.00"), Decimal("8450.00"), 0)
    assert summary.model_dump(mode="json")["totals"]["spending_actual"] == "796.49"


def test_an_archived_category_shows_while_it_has_money_or_a_plan() -> None:
    summary = build_summary("2026-03", CATEGORIES, [], [{"category_id": "00000000-0000-0000-0000-000000000005", "income": 0, "spending": 5}], [])
    assert "Old stuff" in {line.name for line in summary.lines}


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token(user_id=ME)}"
    return client


def reply_summary(fake: FakeSupabase) -> None:
    fake.reply(200, [LEDGER_ROW])
    fake.reply(200, CATEGORIES)
    fake.reply(200, [])
    fake.reply(200, [])
    fake.reply(200, [{"amount": "-2500", "recurring": {"category_id": "00000000-0000-0000-0000-000000000002"}}])


def test_month_summary_asks_sql_for_the_month(api: TestClient, fake_db: FakeSupabase) -> None:
    reply_summary(fake_db)
    body = api.get(f"/budget/ledgers/{LEDGER}/months/2026-12").json()
    assert body["month"] == "2026-12"
    totals_call = json.loads(fake_db.requests[3].content)
    assert (totals_call["p_from"], totals_call["p_to"]) == ("2026-12-01", "2027-01-01")
    assert fake_db.requests[4].url.params["and"] == "(due_date.gte.2026-12-01,due_date.lt.2027-01-01)"
    assert body["totals"]["spending_upcoming"] == "2500.00"


@pytest.mark.parametrize("month", ["2026-13", "2026-3", "march"])
def test_bad_months_are_rejected(api: TestClient, fake_db: FakeSupabase, month: str) -> None:
    assert api.get(f"/budget/ledgers/{LEDGER}/months/{month}").status_code == 422


def test_plan_a_top_level_category_or_remove_the_plan(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"parent_id": None}])
    fake_db.reply(201)
    reply_summary(fake_db)
    assert api.put(f"/budget/ledgers/{LEDGER}/months/2026-03/plan/00000000-0000-0000-0000-000000000003", json={"amount": "1 200,00"}).status_code == 200
    saved = fake_db.requests[1]
    assert json.loads(saved.content) == {"ledger_id": LEDGER, "month": "2026-03-01", "category_id": "00000000-0000-0000-0000-000000000003", "amount": "1200.00"}
    assert "merge-duplicates" in saved.headers["Prefer"]

    fake_db.reply(200, [{"parent_id": None}])
    fake_db.reply(204)
    reply_summary(fake_db)
    api.put(f"/budget/ledgers/{LEDGER}/months/2026-03/plan/00000000-0000-0000-0000-000000000003", json={"amount": None})
    assert fake_db.requests[8].method == "DELETE"


def test_subcategories_and_negative_plans_are_refused(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"parent_id": "00000000-0000-0000-0000-000000000003"}])
    assert api.put(f"/budget/ledgers/{LEDGER}/months/2026-03/plan/00000000-0000-0000-0000-000000000004", json={"amount": "10"}).status_code == 422
    fake_db.reply(200, [{"parent_id": None}])
    assert api.put(f"/budget/ledgers/{LEDGER}/months/2026-03/plan/00000000-0000-0000-0000-000000000003", json={"amount": "-10"}).status_code == 422


def test_copy_previous_keeps_what_is_already_planned(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"category_id": "00000000-0000-0000-0000-000000000003", "amount": 1200}])
    fake_db.reply(201)
    reply_summary(fake_db)
    api.post(f"/budget/ledgers/{LEDGER}/months/2026-01/copy-previous")
    assert fake_db.requests[0].url.params["month"] == "eq.2025-12-01"
    assert "ignore-duplicates" in fake_db.requests[1].headers["Prefer"]
    fake_db.reply(200, [])
    assert api.post(f"/budget/ledgers/{LEDGER}/months/2026-01/copy-previous").status_code == 404


def test_trend_fills_quiet_months_with_zeros(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"month": "2026-02-01", "income": 8450, "spending": "3120.40"}])
    points = api.get(f"/budget/ledgers/{LEDGER}/trend", params={"end": "2026-03", "months": 3}).json()
    assert points == [
        {"month": "2026-01", "income": "0.00", "spending": "0.00"},
        {"month": "2026-02", "income": "8450.00", "spending": "3120.40"},
        {"month": "2026-03", "income": "0.00", "spending": "0.00"},
    ]
    call = json.loads(fake_db.requests[1].content)
    assert (call["p_from"], call["p_to"]) == ("2026-01-01", "2026-04-01")
