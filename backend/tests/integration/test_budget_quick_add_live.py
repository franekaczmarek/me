"""Quick add with the real Claude (opt-in: costs money)."""

import os
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings

pytestmark = pytest.mark.skipif(
    not (os.environ.get("RUN_CLAUDE_TESTS") == "1" and get_settings().anthropic_api_key),
    reason="Live Claude test: set RUN_CLAUDE_TESTS=1 and ANTHROPIC_API_KEY (costs money)",
)


def test_live_claude_reads_a_polish_note(api: TestClient) -> None:
    ledger = next(b for b in api.get("/budget/ledgers").json() if not b["shared"])["id"]
    cats = {c["id"]: c["name"] for c in api.get(f"/budget/ledgers/{ledger}/categories").json()}
    today = date(2026, 3, 4)  # a Wednesday
    result = api.post(f"/budget/ledgers/{ledger}/parse",
                      json={"text": "biedronka 54,20 wczoraj, paliwo 250 zł w poniedziałek, pensja 8450", "today": str(today)}).json()
    got = [(t["amount"], t["date"], cats.get(t["category_id"])) for t in result["transactions"]]
    assert got == [
        ("-54.20", str(today - timedelta(days=1)), "Groceries"),
        ("-250.00", str(today - timedelta(days=2)), "Fuel"),
        ("8450.00", str(today), "Salary"),
    ]
