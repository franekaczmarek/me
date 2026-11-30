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


def no_matches(fake: FakeSupabase) -> None:
    """Other accounts' transactions, account names and unpaid bills: nothing to link to."""
    for _ in range(3):
        fake.reply(200, [])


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
    no_matches(fake_db)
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
    no_matches(fake_db)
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
    fake_db.reply(201, [{"id": "t0", "dedupe_hash": "h0"}, {"id": "t2", "dedupe_hash": "h2"}])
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
    fake_db.reply(201, [{"id": "t0", "dedupe_hash": "h0"}, {"id": "t2", "dedupe_hash": "h2"}, {"id": "t3", "dedupe_hash": "h3"}])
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
    fake_db.reply(201, [{"id": "t0", "dedupe_hash": "h0"}])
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
    no_matches(fake_db)
    fake_db.reply_with(echo_import)
    body = upload(api, "mbank").json()
    assert body["warning"] == "No category suggestions this time: Can't reach Claude right now."
    assert len(body["rows"]) == 6 and all(r["category_id"] is None for r in body["rows"])


SAVINGS = "88888888-8888-8888-8888-888888888888"


def test_upload_finds_own_transfers_and_bills(api: TestClient, fake_db: FakeSupabase) -> None:
    rows = read_table(decode((FILES / "mbank.csv").read_bytes()))
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(200, [{"fingerprint": fingerprint(rows[8]), "bank": "mBank", "mapping": MAPPINGS["mbank"].model_dump()}])
    fake_db.reply(200, [])
    fake_db.reply(200, [])  # categories
    fake_db.reply(200, [])  # rules
    fake_db.reply(200, [{"id": "sav-1", "account_id": SAVINGS, "date": "2026-03-05", "amount": "1000.00", "transfer_id": None}])
    fake_db.reply(200, [{"id": SAVINGS, "name": "Savings"}, {"id": ACCOUNT, "name": "Main"}])
    fake_db.reply(200, [
        {"id": "occ-fuel", "due_date": "2026-03-05", "amount": "-240", "recurring": {"name": "Car fuel", "category_id": FOOD, "account_id": ACCOUNT}},
        {"id": "occ-other", "due_date": "2026-03-05", "amount": "-250", "recurring": {"name": "Theirs", "category_id": None, "account_id": SAVINGS}},
    ])
    fake_db.reply_with(echo_import)
    body = upload(api, "mbank").json()
    by_desc = {r["description"]: r for r in body["rows"]}
    own = by_desc["PRZELEW WŁASNY NA OSZCZĘDNOŚCI"]
    assert (own["transfer_match"]["transaction_id"], own["transfer_match"]["account_name"]) == ("sav-1", "Savings")
    fuel = by_desc["ORLEN STACJA NR 432 WARSZAWA"]
    assert (fuel["bill_match"]["occurrence_id"], fuel["category_id"], fuel["source"]) == ("occ-fuel", FOOD, "bill")
    loads = fake_db.requests[6].url.params
    assert (loads["account_id"], loads["and"]) == (f"neq.{ACCOUNT}", "(date.gte.2026-02-20,date.lte.2026-03-17)")
    assert loads["investment_id"] == "is.null"  # money moved to investments has no other side to find


def matched_import() -> dict:
    rows = [
        {**IMPORT_ROW["rows"][0], "description": "PRZELEW WŁASNY", "amount": "-1000.00",
         "transfer_match": {"transaction_id": "sav-1", "account_id": SAVINGS, "account_name": "Savings", "date": "2026-03-02", "transfer_id": None}},
        {**IMPORT_ROW["rows"][1], "duplicate": False, "category_id": FOOD, "source": "bill",
         "bill_match": {"occurrence_id": "occ-rent", "name": "Rent", "due_date": "2026-03-05", "amount": "-2500.00", "category_id": FOOD}},
        {**IMPORT_ROW["rows"][2], "own_transfer": True},
    ]
    return {**IMPORT_ROW, "rows": rows}


def test_confirm_joins_transfers_and_pays_bills(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [matched_import()])
    fake_db.reply(201, [{"id": "t0", "dedupe_hash": "h0"}, {"id": "t1", "dedupe_hash": "h1"}, {"id": "t2", "dedupe_hash": "h2"}])
    fake_db.reply(200)  # the other side joins the transfer
    fake_db.reply(200, [{"id": "occ-rent"}])  # the bill is paid
    fake_db.reply(200)  # its reminder ticked off
    fake_db.reply(200, [{**IMPORT_ROW, "status": "done", "imported": 3, "imported_at": "2026-03-04T10:01:00+00:00"}])
    api.post(f"/budget/imports/{IMPORT}/confirm", json={})
    saved = json.loads(fake_db.requests[1].content)
    transfer_id = saved[0]["transfer_id"]
    assert transfer_id and saved[0]["category_id"] is None
    assert saved[1]["transfer_id"] is None and saved[1]["category_id"] == FOOD
    assert saved[2]["transfer_id"] and saved[2]["transfer_id"] != transfer_id  # one-sided, waiting for its other side
    other = fake_db.requests[2]
    assert (other.url.params["id"], json.loads(other.content)) == ("eq.sav-1", {"transfer_id": transfer_id, "category_id": None})
    bill = fake_db.requests[3]
    assert (bill.url.params["id"], json.loads(bill.content)["transaction_id"]) == ("eq.occ-rent", "t1")
    task = fake_db.requests[4]
    assert (task.url.params["source_ref"], json.loads(task.content)["status"]) == ("eq.occ-rent", "done")


def test_matches_can_be_turned_off(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [matched_import()])
    fake_db.reply(201, [{"id": "t0", "dedupe_hash": "h0"}, {"id": "t1", "dedupe_hash": "h1"}, {"id": "t2", "dedupe_hash": "h2"}])
    fake_db.reply(200, [{**IMPORT_ROW, "status": "done", "imported": 3, "imported_at": "2026-03-04T10:01:00+00:00"}])
    body = {"rows": [{"index": 0, "as_transfer": False}, {"index": 1, "pay_bill": False}, {"index": 2, "as_transfer": False}]}
    api.post(f"/budget/imports/{IMPORT}/confirm", json=body)
    saved = json.loads(fake_db.requests[1].content)
    assert [r["transfer_id"] for r in saved] == [None, None, None]
    assert [r.method for r in fake_db.requests] == ["GET", "POST", "PATCH"]  # nothing joined or paid


def upload_pdf(api: TestClient, data: bytes, name: str = "wyciag.pdf"):
    return api.post(f"/budget/ledgers/{LEDGER}/imports", data={"account_id": ACCOUNT}, files={"file": (name, data, "application/pdf")})


PDF_ANSWER = {
    "bank": "Bank Testowy", "opening_balance": "1000.00", "closing_balance": "6805.81",
    "transactions": [
        {"date": "2026-03-02", "amount": "-54.20", "description": "BIEDRONKA 1234 KRAKOW", "payee": ""},
        {"date": "2026-03-04", "amount": "-2500.00", "description": "Przelew wynajem", "payee": "ANNA NOWAK"},
        {"date": "2026-03-05", "amount": "8450.00", "description": "Wynagrodzenie 02/2026", "payee": "ACME"},
    ],
}


def test_a_pdf_is_read_by_claude_and_checked(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    from tests.apps.budget.pdf_fixture import statement_pdf

    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(200, [])  # nothing imported before
    fake_db.reply(200, [])  # categories
    fake_db.reply(200, [])  # rules
    no_matches(fake_db)
    fake_db.reply_with(echo_import)
    claude.reply_next(PDF_ANSWER)  # Netflix is missing: the balances don't add up
    body = upload_pdf(api, statement_pdf()).json()
    assert (body["bank"], len(body["rows"]), body["rows"][2]["payee"]) == ("Bank Testowy", 3, "ACME")
    assert "add up to 5895.80" in body["warning"]
    document = claude.calls[0]["messages"][0]["content"][0]
    assert (document["type"], document["source"]["media_type"]) == ("document", "application/pdf")
    assert claude.calls[0]["output_config"]["effort"] == "low"


def test_pdf_problems(api: TestClient, fake_db: FakeSupabase, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core.config import get_settings
    from tests.apps.budget.pdf_fixture import statement_pdf

    for _ in range(2):
        fake_db.reply(200, [LEDGER_ROW])
        fake_db.reply(200, [{"id": ACCOUNT}])
    broken = upload_pdf(api, b"<html>not a pdf</html>")
    assert (broken.status_code, broken.json()["detail"]) == (422, "This PDF couldn't be read.")
    monkeypatch.setattr(get_settings(), "anthropic_api_key", "")
    assert upload_pdf(api, statement_pdf()).status_code == 503
    too_big = upload_pdf(api, b"%PDF-" + b"0" * (10 * 1024 * 1024))
    assert too_big.status_code == 413


def test_a_pdf_without_transactions(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    from tests.apps.budget.pdf_fixture import statement_pdf

    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}])
    claude.reply({**PDF_ANSWER, "transactions": []})
    response = upload_pdf(api, statement_pdf())
    assert (response.status_code, response.json()["detail"]) == (422, "No transactions were found in this PDF.")
