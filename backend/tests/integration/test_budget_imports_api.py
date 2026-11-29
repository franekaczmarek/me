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
    assert claude.calls == []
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
