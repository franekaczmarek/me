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


def test_a_joint_account_with_deposits_and_spending_split_in_half(
    api: TestClient, api2: TestClient, supa: Supa, supa2: Supa, shared: dict
) -> None:
    lid, joint = shared["ledger"], shared["account"]
    accounts = api.get(f"/budget/ledgers/{lid}/accounts").json()
    assert (accounts[0]["name"], accounts[0]["owner_id"]) == ("Joint account", None)
    deposits_category = next(c for c in api.get(f"/budget/ledgers/{lid}/categories").json() if c["name"] == "Deposits")
    julias = api2.post(f"/budget/ledgers/{lid}/accounts", json={"name": "Julia's", "owner_id": supa2.user_id, "opening_balance": "5000"}).json()

    # Franek deposits 3000; Julia moves 2000 from her own account; they spend 4000 jointly.
    assert api.post(f"/budget/ledgers/{lid}/transactions", json={
        "account_id": joint, "date": "2026-03-01", "amount": "3000", "paid_by": supa.user_id, "category_id": deposits_category["id"],
    }).status_code == 201
    assert api2.post(f"/budget/ledgers/{lid}/transfers", json={
        "from_account_id": julias["id"], "to_account_id": joint, "date": "2026-03-01", "amount": "2000",
    }).status_code == 201
    assert api.post(f"/budget/ledgers/{lid}/transactions", json={"account_id": joint, "date": "2026-03-05", "amount": "-4000"}).status_code == 201

    board = api.get(f"/budget/ledgers/{lid}/balances").json()
    people = {p["user_id"]: p for p in board["people"]}
    assert (people[supa.user_id]["deposited"], people[supa.user_id]["share"], people[supa.user_id]["net"]) == ("3000.00", "2000.00", "1000.00")
    assert (people[supa2.user_id]["deposited"], people[supa2.user_id]["share"], people[supa2.user_id]["net"]) == ("2000.00", "2000.00", "0.00")
    assert board["unspent_deposits"] == "1000.00"
    assert board["debts"] == []

    # Another 1000 from the joint account: Julia is now 500 behind.
    api2.post(f"/budget/ledgers/{lid}/transactions", json={"account_id": joint, "date": "2026-03-06", "amount": "-1000"})
    board = api2.get(f"/budget/ledgers/{lid}/balances").json()
    assert [(d["from_user_id"], d["to_user_id"], d["amount"]) for d in board["debts"]] == [(supa2.user_id, supa.user_id, "500.00")]
    assert board["unspent_deposits"] == "0.00"
