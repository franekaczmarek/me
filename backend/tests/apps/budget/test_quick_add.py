import json
from datetime import date

from fastapi.testclient import TestClient

from app.apps.budget.quick_add import ClaudeDrafts, clean
from tests.fake_claude import FakeClaude
from tests.fake_supabase import FakeSupabase

TODAY = date(2026, 3, 4)
LEDGER = "44444444-4444-4444-4444-444444444444"
MAIN, CARD, OLD = (f"{n}5555555-5555-5555-5555-555555555555" for n in "567")
GROC, FUEL, SALARY = (f"0000000{n}-0000-0000-0000-000000000000" for n in "abc")
ACCOUNTS = [{"id": MAIN, "name": "Main", "archived": False}, {"id": CARD, "name": "Revolut", "archived": False},
            {"id": OLD, "name": "Old", "archived": True}]
CATEGORIES = [
    {"id": GROC, "ledger_id": LEDGER, "parent_id": None, "name": "Groceries", "kind": "expense", "color": "#4cc9a0", "archived": False, "position": 0},
    {"id": FUEL, "ledger_id": LEDGER, "parent_id": None, "name": "Fuel", "kind": "expense", "color": "#f2c14e", "archived": False, "position": 1},
    {"id": SALARY, "ledger_id": LEDGER, "parent_id": None, "name": "Salary", "kind": "income", "color": "#56a8f5", "archived": False, "position": 0},
]


def t(**fields: object) -> dict:
    return {"kind": "expense", "amount": "54.20", "date": "2026-03-03", "description": "Biedronka", "payee": "",
            "category_id": None, "account_id": None} | fields


def test_drafts_are_checked_and_rules_win() -> None:
    answer = ClaudeDrafts.model_validate({"transactions": [
        t(category_id=FUEL),  # the rule says groceries
        t(kind="income", amount="8 450,00", description="Pensja", category_id=SALARY, account_id=CARD),
        t(description="Paliwo", amount="250", category_id=SALARY),  # an income category for an expense
        t(description="Old", amount="10", date="2025-01-01", account_id=OLD),
        t(description="Nothing", amount="0"),
        t(description="Garbage", amount="lots"),
    ]})
    result = clean(answer, TODAY, ACCOUNTS, CATEGORIES, [{"pattern": "biedronka", "category_id": GROC}])
    d = result.transactions
    assert [(str(x.amount), x.description, str(x.category_id) if x.category_id else None, x.category_source) for x in d] == [
        ("-54.20", "Biedronka", GROC, "rule"),
        ("8450.00", "Pensja", SALARY, "claude"),
        ("-250.00", "Paliwo", None, None),
        ("-10.00", "Old", None, None),
    ]
    assert str(d[1].account_id) == CARD and str(d[0].account_id) == MAIN and str(d[3].account_id) == MAIN
    assert d[3].date == TODAY
    assert result.warnings == [
        "“Old” pointed to 2025-01-01; it was set to today.",
        "“Nothing” had no usable amount; it was left out.",
        "Couldn't read the amount of “Garbage”; it was left out.",
    ]


def test_parse_endpoint_sends_context_and_saves_nothing(client: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    from tests.conftest import make_token

    client.headers["Authorization"] = f"Bearer {make_token()}"
    fake_db.reply(200, [{"id": LEDGER, "name": "My budget", "currency": "PLN", "household_id": None, "owner_id": "11111111-1111-1111-1111-111111111111"}])
    fake_db.reply(200, ACCOUNTS)
    fake_db.reply(200, CATEGORIES)
    fake_db.reply(200, [])
    claude.reply({"transactions": [t()]})
    response = client.post(f"/budget/ledgers/{LEDGER}/parse", json={"text": "biedronka 54,20 wczoraj", "today": "2026-03-04"})
    assert response.status_code == 200, response.text
    assert response.json()["transactions"][0]["amount"] == "-54.20"
    sent = json.loads(claude.calls[0]["messages"][0]["content"])
    assert sent["calendar"][1] == {"date": "2026-03-03", "weekday": "Tuesday"}
    assert [a["name"] for a in sent["accounts"]] == ["Main", "Revolut"]
    assert claude.calls[0]["output_config"]["effort"] == "low"
    assert all(r.method == "GET" for r in fake_db.requests)
