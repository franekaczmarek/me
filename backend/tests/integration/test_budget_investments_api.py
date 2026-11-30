"""Investments and net worth against the real Supabase project."""

from collections.abc import Iterator
from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

TODAY = date.today()


@pytest.fixture
def setup(api: TestClient, tag: str) -> Iterator[dict]:
    ledger = next(b for b in api.get("/budget/ledgers").json() if not b["shared"])
    account = api.post(f"/budget/ledgers/{ledger['id']}/accounts", json={"name": f"{tag} main", "opening_balance": "20000"}).json()
    yield {"ledger": ledger["id"], "account": account["id"]}
    for item in api.get(f"/budget/ledgers/{ledger['id']}/investments").json()["investments"]:
        if item["name"].startswith(tag):
            api.delete(f"/budget/investments/{item['id']}")
    page = api.get(f"/budget/ledgers/{ledger['id']}/transactions", params={"account_id": account["id"], "limit": 200}).json()
    for t in page["items"]:
        api.delete(f"/budget/transactions/{t['id']}")
    api.delete(f"/budget/accounts/{account['id']}")


def test_an_ike_with_deposits_value_and_net_worth(api: TestClient, setup: dict, tag: str) -> None:
    ledger, params = setup["ledger"], {"today": str(TODAY)}
    before = api.get(f"/budget/ledgers/{ledger}/net-worth", params=params).json()
    ike = api.post(f"/budget/ledgers/{ledger}/investments", params=params, json={"name": f"{tag} IKE", "kind": "ike"})
    assert ike.status_code == 201, ike.text
    ike_id = ike.json()["id"]

    # 10 000 from the main account a year ago: a transfer there, not spending.
    year_ago = TODAY - timedelta(days=365)
    paid = api.post(f"/budget/investments/{ike_id}/entries", params=params,
                    json={"date": str(year_ago), "kind": "deposit", "amount": "10000", "account_id": setup["account"]}).json()
    moved = api.get(f"/budget/ledgers/{ledger}/transactions", params={"account_id": setup["account"]}).json()["items"]
    assert [(t["amount"], t["description"], t["investment_id"]) for t in moved] == [("-10000.00", f"Deposit to {tag} IKE", ike_id)]
    assert moved[0]["transfer_id"]
    assert api.put(f"/budget/transactions/{moved[0]['id']}", json={"account_id": setup["account"], "date": str(TODAY), "amount": "-1"}).status_code == 409
    assert paid["invested"] == "10000.00" and paid["value"] == "10000.00"

    # Its value today: 11 000 → 10 % a year.
    valued = api.post(f"/budget/investments/{ike_id}/entries", params=params, json={"date": str(TODAY), "kind": "value", "amount": "11000"}).json()
    assert (valued["value"], valued["gain"], valued["last_valued"]) == ("11000.00", "1000.00", str(TODAY))
    assert valued["xirr"] == pytest.approx(0.1, abs=0.002)
    assert valued["history"][-1] == {"date": str(TODAY), "value": "11000.00", "invested": "10000.00"}

    # Net worth: the account lost 10 000, the investments gained 11 000.
    after = api.get(f"/budget/ledgers/{ledger}/net-worth", params=params).json()
    assert Decimal(after["investments"]) - Decimal(before["investments"]) == Decimal("11000")
    assert Decimal(after["total"]) - Decimal(before["total"]) == Decimal("1000")  # −10 000 from the account, +11 000 invested
    portfolio = api.get(f"/budget/ledgers/{ledger}/investments", params=params).json()
    assert any(i["id"] == ike_id and i["value"] == "11000.00" for i in portfolio["investments"])

    # Removing the deposit removes its transfer too.
    deposit = next(e for e in valued["entries"] if e["kind"] == "deposit")
    api.delete(f"/budget/investment-entries/{deposit['id']}", params=params)
    assert api.get(f"/budget/ledgers/{ledger}/transactions", params={"account_id": setup["account"]}).json()["items"] == []
