"""Plan vs actual against the real database: the SQL totals (splits, refunds, transfers, planned)."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

MONTH = "2019-05"  # a month no other test uses


@pytest.fixture
def budget(api: TestClient, tag: str) -> Iterator[dict]:
    ledger = next(b for b in api.get("/budget/ledgers").json() if not b["shared"])["id"]
    main = api.post(f"/budget/ledgers/{ledger}/accounts", json={"name": f"{tag} main"}).json()["id"]
    savings = api.post(f"/budget/ledgers/{ledger}/accounts", json={"name": f"{tag} savings"}).json()["id"]
    cats = {c["name"]: c["id"] for c in api.get(f"/budget/ledgers/{ledger}/categories").json()}
    yield {"ledger": ledger, "main": main, "savings": savings, "cats": cats}
    for account in (main, savings):
        page = api.get(f"/budget/ledgers/{ledger}/transactions", params={"account_id": account, "limit": 200}).json()
        for t in page["items"]:
            api.delete(f"/budget/transactions/{t['id']}")
        api.delete(f"/budget/accounts/{account}")
    for month in (MONTH, "2019-06"):
        for cid in cats.values():
            api.put(f"/budget/ledgers/{ledger}/months/{month}/plan/{cid}", json={"amount": None})


def add(api: TestClient, b: dict, **fields) -> None:
    response = api.post(f"/budget/ledgers/{b['ledger']}/transactions", json={"account_id": b["main"], **fields})
    assert response.status_code == 201, response.text


def test_month_summary_counts_the_right_money(api: TestClient, budget: dict) -> None:
    b, c = budget, budget["cats"]
    add(api, b, date="2019-05-03", amount="-300", category_id=c["Groceries"])
    add(api, b, date="2019-05-09", amount="25.50", category_id=c["Groceries"])  # a refund
    add(api, b, date="2019-05-10", amount="-200", splits=[
        {"category_id": c["Eating out"], "amount": "-50"}, {"category_id": c["Furnishings"], "amount": "-150"},
    ])
    add(api, b, date="2019-05-10", amount="8450", category_id=c["Salary"])
    add(api, b, date="2019-05-20", amount="-99", category_id=c["Groceries"], status="planned")  # not money yet
    add(api, b, date="2019-05-21", amount="-10")  # uncategorized
    add(api, b, date="2019-06-01", amount="-1000", category_id=c["Groceries"])  # next month
    api.post(f"/budget/ledgers/{b['ledger']}/transfers", json={
        "from_account_id": b["main"], "to_account_id": b["savings"], "date": "2019-05-15", "amount": "1000",
    })
    api.put(f"/budget/ledgers/{b['ledger']}/months/{MONTH}/plan/{c['Food']}", json={"amount": "1000"})

    summary = api.get(f"/budget/ledgers/{b['ledger']}/months/{MONTH}").json()
    lines = {line["name"]: line for line in summary["lines"]}
    assert (lines["Food"]["planned"], lines["Food"]["actual"]) == ("1000.00", "324.50")  # 300 - 25.50 + 50
    assert lines["Home"]["actual"] == "150.00"
    assert lines["Salary"]["actual"] == "8450.00"
    assert summary["uncategorized_spending"] == "10.00"
    assert (summary["totals"]["spending_actual"], summary["totals"]["income_actual"]) == ("484.50", "8450.00")

    # Plans copy to the next month, and the trend sees both months.
    copied = api.post(f"/budget/ledgers/{b['ledger']}/months/2019-06/copy-previous").json()
    assert next(line for line in copied["lines"] if line["name"] == "Food")["planned"] == "1000.00"
    trend = api.get(f"/budget/ledgers/{b['ledger']}/trend", params={"end": "2019-06", "months": 2}).json()
    assert [(p["month"], p["spending"], p["income"]) for p in trend] == [
        ("2019-05", "484.50", "8450.00"),  # the same as the month summary: the refund lowers spending
        ("2019-06", "1000.00", "0.00"),
    ]
