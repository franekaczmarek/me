"""Settling up in a real shared budget with two test accounts."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from tests.integration.conftest import Supa


@pytest.fixture
def shared(api: TestClient, api2: TestClient, tag: str) -> Iterator[dict]:
    for client in (api, api2):
        client.post("/households/me/leave")
    api.post("/households", json={"name": "Settle test"})
    code = api.post("/households/me/invites").json()["code"]
    api2.post("/households/join", json={"code": code})
    ledger = api.post("/budget/ledgers", json={"name": f"{tag} ours"}).json()
    account = api.get(f"/budget/ledgers/{ledger['id']}/accounts").json()[0]
    yield {"ledger": ledger["id"], "account": account["id"]}
    api.delete(f"/budget/ledgers/{ledger['id']}")
    api2.post("/households/me/leave")
    api.post("/households/me/leave")


def test_both_pay_and_settle_up(api: TestClient, api2: TestClient, supa: Supa, supa2: Supa, shared: dict) -> None:
    lid, acc = shared["ledger"], shared["account"]

    def pay(client: TestClient, payer: str, amount: str, **extra) -> None:
        r = client.post(f"/budget/ledgers/{lid}/transactions", json={"account_id": acc, "date": "2026-03-04", "amount": amount, "paid_by": payer, **extra})
        assert r.status_code == 201, r.text

    pay(api, supa.user_id, "-100.01")  # equal: Julia's half is 50.00, the odd cent stays with the payer
    pay(api2, supa2.user_id, "-40", share_mode="payer")  # her own thing
    pay(api2, supa2.user_id, "-90", share_mode="custom",
        shares=[{"user_id": supa.user_id, "amount": "-60"}, {"user_id": supa2.user_id, "amount": "-30"}])
    pay(api, supa.user_id, "-5", status="planned")  # not money yet

    board = api.get(f"/budget/ledgers/{lid}/balances").json()
    nets = {p["user_id"]: p["net"] for p in board["people"]}
    assert nets == {supa.user_id: "-10.00", supa2.user_id: "10.00"}  # +100.01 - 50.01 - 60 = -10
    assert [(d["from_user_id"], d["to_user_id"], d["amount"]) for d in board["debts"]] == [(supa.user_id, supa2.user_id, "10.00")]

    settled = api.post(f"/budget/ledgers/{lid}/settlements", json={
        "from_user_id": supa.user_id, "to_user_id": supa2.user_id, "amount": "10", "date": "2026-03-05",
    })
    assert settled.status_code == 201, settled.text
    assert api2.get(f"/budget/ledgers/{lid}/balances").json()["debts"] == []
    assert [s["amount"] for s in api2.get(f"/budget/ledgers/{lid}/settlements").json()] == ["10.00"]
    assert api2.delete(f"/budget/settlements/{settled.json()['id']}").status_code == 204
    assert api.get(f"/budget/ledgers/{lid}/balances").json()["debts"][0]["amount"] == "10.00"

    # Shares are for the budget's people only.
    stranger = "00000000-0000-0000-0000-000000000001"
    bad = api.post(f"/budget/ledgers/{lid}/transactions", json={
        "account_id": acc, "date": "2026-03-04", "amount": "-10", "share_mode": "custom",
        "shares": [{"user_id": stranger, "amount": "-10"}],
    })
    assert bad.status_code == 422


def test_private_budgets_have_nothing_to_settle(api: TestClient) -> None:
    mine = next(b for b in api.get("/budget/ledgers").json() if not b["shared"])
    assert api.get(f"/budget/ledgers/{mine['id']}/balances").status_code == 409
