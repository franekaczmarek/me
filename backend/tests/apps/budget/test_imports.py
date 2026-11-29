import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.apps.budget.statements import decode, fingerprint, read_table
from tests.apps.budget.test_statements import MAPPINGS
from tests.conftest import make_token
from tests.fake_claude import FakeClaude
from tests.fake_supabase import FakeSupabase

ME = "11111111-1111-1111-1111-111111111111"
LEDGER = "44444444-4444-4444-4444-444444444444"
ACCOUNT = "55555555-5555-5555-5555-555555555555"
IMPORT = "66666666-6666-6666-6666-666666666666"
FOOD = "77777777-7777-7777-7777-777777777777"
LEDGER_ROW = {"id": LEDGER, "name": "My budget", "currency": "PLN", "household_id": None, "owner_id": ME}
FILES = Path(__file__).parent / "statements"


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token(user_id=ME)}"
    return client


def upload(api: TestClient, bank: str = "pko", data: bytes | None = None):
    content = data if data is not None else (FILES / f"{bank}.csv").read_bytes()
    return api.post(f"/budget/ledgers/{LEDGER}/imports", data={"account_id": ACCOUNT}, files={"file": (f"{bank}.csv", content, "text/csv")})


def echo_import(request: httpx.Request) -> httpx.Response:
    body = json.loads(request.content)
    return httpx.Response(201, json=[{**body, "id": IMPORT, "status": "review", "imported": 0,
                                      "created_at": "2026-03-04T10:00:00+00:00", "imported_at": None}])


def layout(bank: str) -> dict:
    return {**MAPPINGS[bank].model_dump(), "bank": bank.upper()}


def test_a_new_bank_is_read_by_claude_once_and_remembered(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(200, [])  # no remembered layouts
    claude.reply(layout("pko"))
    fake_db.reply(201)  # profile saved
    fake_db.reply(200, [])  # nothing imported before
    fake_db.reply(200, [])  # categories (none: nothing to suggest)
    fake_db.reply(200, [])  # rules
    fake_db.reply_with(echo_import)
    response = upload(api)
    assert response.status_code == 201, response.text
    body = response.json()
    assert (body["bank"], len(body["rows"]), body["skipped"]) == ("PKO", 4, 0)
    assert body["rows"][1]["amount"] == "-2500.00"
    sent = claude.calls[0]
    assert sent["output_config"]["effort"] == "low"
    assert '"row": 0' in sent["messages"][0]["content"] and "Data operacji" in sent["messages"][0]["content"]
    profile = json.loads(fake_db.requests[3].content)
    header = read_table(decode((FILES / "pko.csv").read_bytes()))[0]
    assert (profile["fingerprint"], profile["mapping"]["amount_column"]) == (fingerprint(header), 3)


def test_a_known_bank_needs_no_claude_and_duplicates_are_marked(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    rows = read_table(decode((FILES / "mbank.csv").read_bytes()))
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(200, [{"fingerprint": fingerprint(rows[8]), "bank": "mBank", "mapping": {**MAPPINGS["mbank"].model_dump(), "header_row": 0}}])

    def already(request: httpx.Request) -> httpx.Response:
        first = request.url.params["dedupe_hash"].removeprefix("in.(").split(",")[0]
        return httpx.Response(200, json=[{"dedupe_hash": first}])

    fake_db.reply_with(already)
    fake_db.reply(200, [])  # categories
    fake_db.reply(200, [])  # rules
    fake_db.reply_with(echo_import)
    body = upload(api, "mbank").json()
    assert claude.calls == []
    assert [r["duplicate"] for r in body["rows"]] == [True, False, False, False, False, False]
    assert body["bank"] == "mBank"


def test_files_that_cant_be_read(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    assert upload(api, data=b"").status_code == 422
    assert upload(api, data=b"x" * (2 * 1024 * 1024 + 1)).status_code == 413
    # Claude's layout must actually read the file.
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(200, [])
    claude.reply({**layout("pko"), "amount_column": 1})
    assert upload(api).status_code == 422


def test_without_claude_only_known_banks_work(api: TestClient, fake_db: FakeSupabase, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "anthropic_api_key", "")
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(200, [])
    assert upload(api).status_code == 503


def test_the_account_must_be_in_the_budget(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [])
    assert upload(api).status_code == 422


IMPORT_ROW = {
    "id": IMPORT, "ledger_id": LEDGER, "account_id": ACCOUNT, "file_name": "pko.csv", "bank": "PKO", "status": "review",
    "rows": [
        {"index": 0, "date": "2026-03-02", "amount": "-54.20", "description": "Biedronka", "payee": "", "dedupe_hash": "h0", "duplicate": False},
        {"index": 1, "date": "2026-03-04", "amount": "-2500.00", "description": "Czynsz", "payee": "", "dedupe_hash": "h1", "duplicate": True},
        {"index": 2, "date": "2026-03-05", "amount": "8450.00", "description": "Pensja", "payee": "", "dedupe_hash": "h2", "duplicate": False},
        {"index": 3, "date": "2026-03-08", "amount": "-89.99", "description": "Netflix", "payee": "", "dedupe_hash": "h3", "duplicate": False},
    ],
    "skipped": 0, "imported": 0, "created_at": "2026-03-04T10:00:00+00:00", "imported_at": None,
}


def test_confirm_adds_new_chosen_rows_with_their_categories(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [IMPORT_ROW])
    fake_db.reply(200, [{"id": FOOD}])
    fake_db.reply(201, [{"id": "t0"}, {"id": "t2"}])
    fake_db.reply(200, [{**IMPORT_ROW, "status": "done", "imported": 2, "imported_at": "2026-03-04T10:01:00+00:00"}])
    body = {"rows": [{"index": 0, "category_id": FOOD, "description": "Weekly shopping"}, {"index": 3, "include": False}]}
    response = api.post(f"/budget/imports/{IMPORT}/confirm", json=body)
    assert (response.status_code, response.json()["imported"]) == (200, 2)
    saved = json.loads(fake_db.requests[2].content)
    assert [(r["dedupe_hash"], r["category_id"], r["description"]) for r in saved] == [
        ("h0", FOOD, "Weekly shopping"), ("h2", None, "Pensja"),  # h1 duplicate, h3 left out
    ]
    assert fake_db.requests[2].url.params["on_conflict"] == "account_id,dedupe_hash"
    assert "ignore-duplicates" in fake_db.requests[2].headers["Prefer"]


def test_confirm_twice_or_with_foreign_categories_is_refused(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{**IMPORT_ROW, "status": "done"}])
    assert api.post(f"/budget/imports/{IMPORT}/confirm", json={}).status_code == 409
    fake_db.reply(200, [IMPORT_ROW])
    fake_db.reply(200, [])
    assert api.post(f"/budget/imports/{IMPORT}/confirm", json={"rows": [{"index": 0, "category_id": FOOD}]}).status_code == 422


GROC = "00000000-0000-0000-0000-00000000000a"


def test_confirm_keeps_suggestions_and_learns_rules(api: TestClient, fake_db: FakeSupabase) -> None:
    rows = [
        {**IMPORT_ROW["rows"][0], "category_id": GROC, "source": "claude", "confidence": "high", "merchant": "biedronka"},
        {**IMPORT_ROW["rows"][2], "category_id": None, "merchant": "acme", "question": "What is this?"},
        {**IMPORT_ROW["rows"][3], "category_id": GROC, "source": "rule", "confidence": "high", "merchant": "netflix"},
    ]
    fake_db.reply(200, [{**IMPORT_ROW, "rows": rows}])
    fake_db.reply(200, [{"id": FOOD}])
    fake_db.reply(201, [{"id": "t0"}, {"id": "t2"}, {"id": "t3"}])
    fake_db.reply(201)  # rules
    fake_db.reply(200, [{**IMPORT_ROW, "status": "done", "imported": 3, "imported_at": "2026-03-04T10:01:00+00:00"}])
    # Row 0 keeps Claude's suggestion; row 2 gets an answer; row 3 keeps its rule (nothing to learn).
    api.post(f"/budget/imports/{IMPORT}/confirm", json={"rows": [{"index": 2, "category_id": FOOD}]})
    saved = json.loads(fake_db.requests[2].content)
    assert [r["category_id"] for r in saved] == [GROC, FOOD, GROC]
    rules = json.loads(fake_db.requests[3].content)
    assert sorted((r["pattern"], r["category_id"]) for r in rules) == [("acme", FOOD), ("biedronka", GROC)]
    assert fake_db.requests[3].url.params["on_conflict"] == "ledger_id,pattern"


def test_confirm_without_remembering(api: TestClient, fake_db: FakeSupabase) -> None:
    rows = [{**IMPORT_ROW["rows"][0], "category_id": GROC, "source": "claude", "merchant": "biedronka"}]
    fake_db.reply(200, [{**IMPORT_ROW, "rows": rows}])
    fake_db.reply(201, [{"id": "t0"}])
    fake_db.reply(200, [{**IMPORT_ROW, "status": "done", "imported": 1, "imported_at": "2026-03-04T10:01:00+00:00"}])
    api.post(f"/budget/imports/{IMPORT}/confirm", json={"rows": [{"index": 0, "remember": False}]})
    assert [r.method for r in fake_db.requests] == ["GET", "POST", "PATCH"]  # no rules saved


def test_a_failing_claude_doesnt_stop_the_import(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    import anthropic

    rows = read_table(decode((FILES / "mbank.csv").read_bytes()))
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(200, [{"fingerprint": fingerprint(rows[8]), "bank": "mBank", "mapping": MAPPINGS["mbank"].model_dump()}])
    fake_db.reply(200, [])
    fake_db.reply(200, [{"id": GROC, "ledger_id": LEDGER, "parent_id": None, "name": "Groceries", "kind": "expense",
                         "color": "#4cc9a0", "archived": False, "position": 0}])
    fake_db.reply(200, [])
    claude.result = anthropic.APIConnectionError(request=httpx.Request("POST", "https://api.anthropic.com"))
    fake_db.reply_with(echo_import)
    body = upload(api, "mbank").json()
    assert body["warning"] == "No category suggestions this time: Can't reach Claude right now."
    assert len(body["rows"]) == 6 and all(r["category_id"] is None for r in body["rows"])
