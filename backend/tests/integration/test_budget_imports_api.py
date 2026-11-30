"""Statement imports against the real database (Claude replaced by the fake)."""

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.apps.budget.statements import decode, fingerprint, read_table
from tests.apps.budget.test_statements import MAPPINGS
from tests.fake_claude import FakeClaude
from tests.integration.conftest import Supa

PKO = (Path(__file__).parents[1] / "apps" / "budget" / "statements" / "pko.csv").read_bytes()
HEADER_PRINT = fingerprint(read_table(decode(PKO))[0])


@pytest.fixture
def account(api: TestClient, supa: Supa, tag: str) -> Iterator[dict]:
    ledger = next(b for b in api.get("/budget/ledgers").json() if not b["shared"])["id"]
    supa.rest("DELETE", "budget_import_profiles", params={"ledger_id": f"eq.{ledger}", "fingerprint": f"eq.{HEADER_PRINT}"})
    account = api.post(f"/budget/ledgers/{ledger}/accounts", json={"name": f"{tag} pko"}).json()
    yield {"ledger": ledger, "id": account["id"]}
    page = api.get(f"/budget/ledgers/{ledger}/transactions", params={"account_id": account["id"], "limit": 200}).json()
    for t in page["items"]:
        api.delete(f"/budget/transactions/{t['id']}")
    api.delete(f"/budget/accounts/{account['id']}")
    supa.rest("DELETE", "budget_import_profiles", params={"ledger_id": f"eq.{ledger}", "fingerprint": f"eq.{HEADER_PRINT}"})


def upload(api: TestClient, account: dict):
    return api.post(f"/budget/ledgers/{account['ledger']}/imports", data={"account_id": account["id"]},
                    files={"file": ("pko.csv", PKO, "text/csv")})


def test_import_review_confirm_and_never_twice(api: TestClient, account: dict, claude: FakeClaude) -> None:
    claude.reply({**MAPPINGS["pko"].model_dump(), "bank": "PKO BP"})
    first = upload(api, account)
    assert first.status_code == 201, first.text
    rows = first.json()["rows"]
    assert [r["amount"] for r in rows] == ["-54.20", "-2500.00", "8450.00", "-89.99"]
    assert not any(r["duplicate"] for r in rows)

    done = api.post(f"/budget/imports/{first.json()['id']}/confirm", json={"rows": [{"index": 3, "include": False}]}).json()
    assert (done["status"], done["imported"]) == ("done", 3)
    balance = next(a for a in api.get(f"/budget/ledgers/{account['ledger']}/accounts").json() if a["id"] == account["id"])["balance"]
    assert balance == "5895.80"  # -54.20 - 2500 + 8450

    # The same file again: the layout is remembered (no Claude), the three imported rows are duplicates.
    claude.calls.clear()
    second = upload(api, account).json()
    assert not any("layout of a bank statement" in call["system"] for call in claude.calls)  # remembered
    assert [r["duplicate"] for r in second["rows"]] == [True, True, True, False]
    again = api.post(f"/budget/imports/{second['id']}/confirm", json={}).json()
    assert again["imported"] == 1  # only the one left out before
    assert api.post(f"/budget/imports/{second['id']}/confirm", json={}).status_code == 409
    listed = api.get(f"/budget/ledgers/{account['ledger']}/imports").json()
    assert {second["id"], first.json()["id"]} <= {i["id"] for i in listed}


# --- live Claude (opt-in) ------------------------------------------------------------------------

import os  # noqa: E402

from app.apps.budget.imports import SCHEMA, SYSTEM_PROMPT, ClaudeLayout, sample  # noqa: E402
from app.apps.budget.statements import apply_mapping, usable  # noqa: E402
from app.core.claude import ask_structured, get_claude  # noqa: E402
from app.core.config import get_settings  # noqa: E402


@pytest.mark.skipif(
    not (os.environ.get("RUN_CLAUDE_TESTS") == "1" and get_settings().anthropic_api_key),
    reason="Live Claude test: set RUN_CLAUDE_TESTS=1 and ANTHROPIC_API_KEY (costs money)",
)
@pytest.mark.parametrize("bank", ["mbank", "pko", "ing", "revolut"])
def test_live_claude_reads_each_banks_layout(bank: str) -> None:
    rows = read_table(decode((Path(__file__).parents[1] / "apps" / "budget" / "statements" / f"{bank}.csv").read_bytes()))
    claude = get_claude(user=None)  # type: ignore[arg-type]
    layout = ask_structured(claude, system=SYSTEM_PROMPT, content=sample(rows), schema=SCHEMA, model=ClaudeLayout,
                            effort="low", what="sense of this file", max_tokens=4000)
    assert usable(rows, layout)
    expected = MAPPINGS[bank]
    assert (layout.header_row, layout.amount_column) == (expected.header_row, expected.amount_column)
    # The transaction or the booking date are both fine (e.g. Revolut's "Started" or "Completed Date").
    assert layout.date_column in {expected.date_column, expected.date_column + 1}
    got = [(r.amount, r.description) for r in apply_mapping(rows, layout)[0]]
    want = [(r.amount, r.description) for r in apply_mapping(rows, expected)[0]]
    assert [a for a, _ in got] == [a for a, _ in want]
    assert all(d for _, d in got)


def test_categories_are_suggested_then_learned_as_rules(api: TestClient, supa: Supa, account: dict, claude: FakeClaude, tag: str) -> None:
    cats = {c["name"]: c["id"] for c in api.get(f"/budget/ledgers/{account['ledger']}/categories").json()}
    for pattern in ("biedronka", "anna nowak wynajem", "acme", "netflix"):  # left over by an interrupted run
        supa.rest("DELETE", "budget_rules", params={"ledger_id": f"eq.{account['ledger']}", "pattern": f"eq.{pattern}"})
    claude.reply_next({**MAPPINGS["pko"].model_dump(), "bank": "PKO BP"})
    claude.reply_next({"rows": [
        {"index": 0, "category_id": cats["Groceries"], "confidence": "high", "merchant": "biedronka", "question": None},
        {"index": 1, "category_id": None, "confidence": "low", "merchant": "anna nowak wynajem", "question": "Is this the rent?"},
        {"index": 2, "category_id": cats["Salary"], "confidence": "high", "merchant": "acme", "question": None},
        {"index": 3, "category_id": cats["Subscriptions"], "confidence": "medium", "merchant": "netflix", "question": None},
    ]})
    first = upload(api, account).json()
    by_index = {r["index"]: r for r in first["rows"]}
    assert (by_index[0]["category_id"], by_index[0]["source"]) == (cats["Groceries"], "claude")
    assert (by_index[1]["category_id"], by_index[1]["question"]) == (None, "Is this the rent?")
    # The user answers the question; everything else stays as suggested.
    api.post(f"/budget/imports/{first['id']}/confirm", json={"rows": [{"index": 1, "category_id": cats["Rent"]}]})
    rules = {r["pattern"]: r["category_id"] for r in api.get(f"/budget/ledgers/{account['ledger']}/rules").json()}
    assert rules["biedronka"] == cats["Groceries"] and rules["anna nowak wynajem"] == cats["Rent"]

    # Another account, same kind of file: rules categorise it without asking Claude.
    other = api.post(f"/budget/ledgers/{account['ledger']}/accounts", json={"name": f"{tag} second"}).json()
    try:
        claude.calls.clear()
        second = api.post(f"/budget/ledgers/{account['ledger']}/imports", data={"account_id": other["id"]},
                          files={"file": ("pko.csv", PKO, "text/csv")}).json()
        assert claude.calls == []  # layout remembered, every row matched a rule
        assert [(r["source"], r["category_id"]) for r in second["rows"]] == [
            ("rule", cats["Groceries"]), ("rule", cats["Rent"]), ("rule", cats["Salary"]), ("rule", cats["Subscriptions"]),
        ]
        api.delete(f"/budget/imports/{second['id']}")
    finally:
        api.delete(f"/budget/accounts/{other['id']}")
        for pattern in ("biedronka", "anna nowak wynajem", "acme", "netflix"):
            supa.rest("DELETE", "budget_rules", params={"ledger_id": f"eq.{account['ledger']}", "pattern": f"eq.{pattern}"})


@pytest.mark.skipif(
    not (os.environ.get("RUN_CLAUDE_TESTS") == "1" and get_settings().anthropic_api_key),
    reason="Live Claude test: set RUN_CLAUDE_TESTS=1 and ANTHROPIC_API_KEY (costs money)",
)
def test_live_claude_categorises_polish_transactions(api: TestClient, supa: Supa) -> None:
    from app.apps.budget.categorize import suggest
    from app.core.supabase import Supabase, get_http_client

    ledger = next(b for b in api.get("/budget/ledgers").json() if not b["shared"])["id"]
    cats = {c["id"]: c["name"] for c in api.get(f"/budget/ledgers/{ledger}/categories").json()}
    db = Supabase(get_http_client(), supa.token, supa.user_id)
    rows = [
        {"index": 0, "amount": "-54.20", "description": "BIEDRONKA 1234 KRAKÓW ZAKUP PRZY UŻYCIU KARTY", "payee": "", "duplicate": False},
        {"index": 1, "amount": "-250.00", "description": "ORLEN STACJA NR 432 WARSZAWA", "payee": "", "duplicate": False},
        {"index": 2, "amount": "8450.00", "description": "WYNAGRODZENIE ZA 02/2026", "payee": "ACME SP. Z O.O.", "duplicate": False},
        {"index": 3, "amount": "-89.99", "description": "Płatność web www.netflix.com", "payee": "", "duplicate": False},
        {"index": 4, "amount": "-250.00", "description": "PRZELEW", "payee": "JAN KOWALSKI", "duplicate": False},
    ]
    result = suggest(db, get_claude(user=None), ledger, rows)  # type: ignore[arg-type]
    got = {i: cats.get(str(s.category_id)) for i, s in result.items()}
    assert (got[0], got[1], got[2], got[3]) == ("Groceries", "Fuel", "Salary", "Subscriptions")
    assert result[0].merchant == "biedronka"
    assert result[4].question  # a transfer to a person: Claude asks what it was


MBANK = (Path(__file__).parents[1] / "apps" / "budget" / "statements" / "mbank.csv").read_bytes()
MBANK_PRINT = fingerprint(read_table(decode(MBANK))[8])


def test_imports_join_own_transfers_and_pay_bills(api: TestClient, supa: Supa, account: dict, claude: FakeClaude, tag: str) -> None:
    claude.reply({"rows": []})  # no category suggestions: nothing is learned
    ledger = account["ledger"]
    supa.rest("DELETE", "budget_import_profiles", params={"ledger_id": f"eq.{ledger}", "fingerprint": f"eq.{MBANK_PRINT}"})
    supa.rest("POST", "budget_import_profiles", json={
        "ledger_id": ledger, "fingerprint": MBANK_PRINT, "bank": "mBank", "header": [], "mapping": MAPPINGS["mbank"].model_dump(),
    })
    savings = api.post(f"/budget/ledgers/{ledger}/accounts", json={"name": f"{tag} savings"}).json()
    other_side = api.post(f"/budget/ledgers/{ledger}/transactions", json={
        "account_id": savings["id"], "date": "2026-03-06", "amount": "1000", "description": f"{tag} from main",
    }).json()
    fuel = api.post(f"/budget/ledgers/{ledger}/recurring", params={"today": "2026-02-20"}, json={
        "name": f"{tag} fuel", "amount": "-245", "account_id": account["id"], "starts_on": "2026-03-04", "ends_on": "2026-03-04",
    }).json()
    try:
        upload = api.post(f"/budget/ledgers/{ledger}/imports", data={"account_id": account["id"]},
                          files={"file": ("mbank.csv", MBANK, "text/csv")}).json()
        rows = {r["description"]: r for r in upload["rows"]}
        assert rows["PRZELEW WŁASNY NA OSZCZĘDNOŚCI"]["transfer_match"]["transaction_id"] == other_side["id"]
        assert rows["ORLEN STACJA NR 432 WARSZAWA"]["bill_match"]["name"] == f"{tag} fuel"
        api.post(f"/budget/imports/{upload['id']}/confirm", json={})

        page = api.get(f"/budget/ledgers/{ledger}/transactions", params={"account_id": account["id"], "limit": 200}).json()["items"]
        moved = next(t for t in page if t["description"].startswith("PRZELEW WŁASNY"))
        joined = api.get(f"/budget/ledgers/{ledger}/transactions", params={"account_id": savings["id"]}).json()["items"][0]
        assert moved["transfer_id"] and moved["transfer_id"] == joined["transfer_id"]
        orlen = next(t for t in page if t["description"].startswith("ORLEN"))
        occurrence = api.get(f"/budget/ledgers/{ledger}/occurrences", params={"start": "2026-03-01", "end": "2026-03-31"}).json()
        paid = next(o for o in occurrence if o["recurring_id"] == fuel["id"])
        assert (paid["status"], paid["transaction_id"]) == ("paid", orlen["id"])
    finally:
        api.delete(f"/budget/recurring/{fuel['id']}")
        for t in api.get(f"/budget/ledgers/{ledger}/transactions", params={"account_id": savings["id"]}).json()["items"]:
            api.delete(f"/budget/transactions/{t['id']}")
        api.delete(f"/budget/accounts/{savings['id']}")
        supa.rest("DELETE", "budget_import_profiles", params={"ledger_id": f"eq.{ledger}", "fingerprint": f"eq.{MBANK_PRINT}"})


@pytest.mark.skipif(
    not (os.environ.get("RUN_CLAUDE_TESTS") == "1" and get_settings().anthropic_api_key),
    reason="Live Claude test: set RUN_CLAUDE_TESTS=1 and ANTHROPIC_API_KEY (costs money)",
)
def test_live_claude_reads_a_pdf_statement() -> None:
    from app.apps.budget.pdf_statements import read_pdf
    from tests.apps.budget.pdf_fixture import statement_pdf

    answer, rows, skipped, warning = read_pdf(get_claude(user=None), statement_pdf())  # type: ignore[arg-type]
    assert [(str(r.date), str(r.amount)) for r in rows] == [
        ("2026-03-02", "-54.20"), ("2026-03-04", "-2500.00"), ("2026-03-05", "8450.00"), ("2026-03-08", "-89.99"),
    ]
    assert (skipped, warning) == (0, None)  # the balances add up
    assert "BIEDRONKA" in rows[0].description.upper()
