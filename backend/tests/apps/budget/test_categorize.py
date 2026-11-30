import json

import httpx
import pytest

from app.apps.budget.categorize import ClaudeAnswer, check_answer, match_rule, merchant_key, suggest, text_of
from app.core.supabase import Supabase
from tests.fake_claude import FakeClaude
from tests.fake_supabase import FakeSupabase

LEDGER = "44444444-4444-4444-4444-444444444444"
GROC = "00000000-0000-0000-0000-00000000000a"
FOOD = "00000000-0000-0000-0000-00000000000b"
FUEL = "00000000-0000-0000-0000-00000000000c"
SALARY = "00000000-0000-0000-0000-00000000000d"
OLD = "00000000-0000-0000-0000-00000000000e"
CATEGORIES = [
    {"id": FOOD, "ledger_id": LEDGER, "parent_id": None, "name": "Food", "kind": "expense", "color": "#4cc9a0", "archived": False, "position": 0},
    {"id": GROC, "ledger_id": LEDGER, "parent_id": FOOD, "name": "Groceries", "kind": "expense", "color": "#4cc9a0", "archived": False, "position": 0},
    {"id": FUEL, "ledger_id": LEDGER, "parent_id": None, "name": "Fuel", "kind": "expense", "color": "#f2c14e", "archived": False, "position": 1},
    {"id": SALARY, "ledger_id": LEDGER, "parent_id": None, "name": "Salary", "kind": "income", "color": "#4cc9a0", "archived": False, "position": 0},
    {"id": OLD, "ledger_id": LEDGER, "parent_id": None, "name": "Old", "kind": "expense", "color": "#4cc9a0", "archived": True, "position": 2},
]


@pytest.fixture(autouse=True)
def calls_in_order(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core import supabase

    monkeypatch.setattr(supabase, "PARALLEL", False)


def db_for(fake: FakeSupabase) -> Supabase:
    return Supabase(httpx.Client(base_url="https://db.test", transport=httpx.MockTransport(fake.handle)), "t", "u")


def row(index: int, description: str, amount: str = "-10.00", payee: str = "", duplicate: bool = False) -> dict:
    return {"index": index, "amount": amount, "description": description, "payee": payee, "duplicate": duplicate}


def test_merchant_keys_must_appear_in_the_text() -> None:
    text = text_of("BIEDRONKA 1234 KRAKÓW ZAKUP PRZY UŻYCIU KARTY", "")
    assert merchant_key("Biedronka", text) == "biedronka"
    assert merchant_key("Lidl", text) == ""
    assert merchant_key("bi", text) == ""  # too short to be a rule


def test_the_longest_matching_rule_wins_on_whole_words() -> None:
    rules = [{"pattern": "orlen", "category_id": FUEL}, {"pattern": "orlen stop cafe", "category_id": FOOD}]
    assert match_rule(text_of("ORLEN STOP CAFE KRAKÓW", ""), rules)["category_id"] == FOOD
    assert match_rule(text_of("ORLEN STACJA 432", ""), rules)["category_id"] == FUEL
    assert match_rule(text_of("MORLENA SKLEP", ""), rules) is None  # not a whole word


def test_claudes_answer_is_checked() -> None:
    texts = {0: (text_of("BIEDRONKA 1234", ""), False), 1: (text_of("ACME WYNAGRODZENIE", ""), True),
             2: (text_of("PRZELEW J KOWALSKI", ""), False), 3: (text_of("SKLEP", ""), False)}
    answer = ClaudeAnswer(rows=[
        {"index": 0, "category_id": GROC, "confidence": "high", "merchant": "biedronka", "question": "unneeded?"},
        {"index": 1, "category_id": GROC, "confidence": "high", "merchant": "acme", "question": None},  # wrong kind
        {"index": 2, "category_id": None, "confidence": "low", "merchant": "j kowalski", "question": "What was it for?"},
        {"index": 3, "category_id": OLD, "confidence": "medium", "merchant": "", "question": None},  # archived
        {"index": 9, "category_id": GROC, "confidence": "high", "merchant": "", "question": None},  # unknown row
    ])
    result = check_answer(answer, texts, CATEGORIES)
    assert (str(result[0].category_id), result[0].source, result[0].merchant, result[0].question) == (GROC, "claude", "biedronka", None)
    assert (result[1].category_id, result[1].source) == (None, None)
    assert (result[2].merchant, result[2].question) == ("j kowalski", "What was it for?")
    assert result[3].category_id is None
    assert 9 not in result


def test_rules_first_then_claude_once_per_distinct_text() -> None:
    fake = FakeSupabase()
    fake.reply(200, CATEGORIES)
    fake.reply(200, [{"pattern": "orlen", "category_id": FUEL, "hits": 3}])
    claude = FakeClaude()
    claude.reply({"rows": [
        {"index": 1, "category_id": GROC, "confidence": "high", "merchant": "zabka", "question": None},
        {"index": 3, "category_id": SALARY, "confidence": "medium", "merchant": "acme", "question": None},
    ]})
    rows = [row(0, "ORLEN STACJA 432"), row(1, "ZABKA Z1234"), row(2, "ZABKA Z1234"), row(3, "ACME PENSJA", "8450.00"),
            row(4, "ORLEN STACJA 432", duplicate=True)]
    result = suggest(db_for(fake), claude, LEDGER, rows)
    assert (str(result[0].category_id), result[0].source, result[0].merchant) == (FUEL, "rule", "orlen")
    assert str(result[1].category_id) == str(result[2].category_id) == GROC  # asked once, applied to both
    assert str(result[3].category_id) == SALARY
    assert 4 not in result  # duplicates aren't categorised
    sent = json.loads(claude.calls[0]["messages"][0]["content"])
    assert [t["index"] for t in sent["transactions"]] == [1, 3]
    assert sent["earlier_decisions"] == [{"merchant": "orlen", "category": "Fuel"}]
    assert {"id": GROC, "name": "Food › Groceries", "kind": "expense"} in sent["categories"]
    assert all(c["id"] != OLD for c in sent["categories"])
    assert claude.calls[0]["output_config"]["effort"] == "medium"


def test_without_claude_only_rules_apply() -> None:
    fake = FakeSupabase()
    fake.reply(200, CATEGORIES)
    fake.reply(200, [{"pattern": "orlen", "category_id": FUEL, "hits": 1}])
    result = suggest(db_for(fake), None, LEDGER, [row(0, "ORLEN"), row(1, "ZABKA")])
    assert list(result) == [0]


def test_a_rule_of_the_wrong_kind_is_not_applied() -> None:
    fake = FakeSupabase()
    fake.reply(200, CATEGORIES)
    fake.reply(200, [{"pattern": "acme", "category_id": GROC, "hits": 1}])
    assert suggest(db_for(fake), None, LEDGER, [row(0, "ACME REFUND", "20.00")]) == {}


def test_claude_can_say_its_an_own_transfer() -> None:
    texts = {0: (text_of("PRZELEW WŁASNY NA OSZCZĘDNOŚCI", ""), False)}
    answer = ClaudeAnswer(rows=[{"index": 0, "category_id": GROC, "confidence": "high", "merchant": "", "question": "x?", "own_transfer": True}])
    result = check_answer(answer, texts, CATEGORIES)[0]
    assert (result.own_transfer, result.category_id, result.question) == (True, None, None)
