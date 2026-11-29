import json

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.apps.budget.schemas import TransactionIn
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

ME = "11111111-1111-1111-1111-111111111111"
JULIA = "22222222-2222-2222-2222-222222222222"
HOME = "33333333-3333-3333-3333-333333333333"
LEDGER = "44444444-4444-4444-4444-444444444444"
ACCOUNT = "55555555-5555-5555-5555-555555555555"
SHARED = {"id": LEDGER, "name": "Ours", "currency": "PLN", "household_id": HOME, "owner_id": ME}
MEMBERS = [
    {"user_id": ME, "role": "owner", "color": "#ff7a6b", "joined_at": "", "display_name": "Franek", "email": "f@x"},
    {"user_id": JULIA, "role": "member", "color": "#56a8f5", "joined_at": "", "display_name": "Julia", "email": "j@x"},
]


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token(user_id=ME)}"
    return client


def test_custom_shares_must_add_up() -> None:
    base = {"account_id": ACCOUNT, "date": "2026-03-04", "amount": "-90", "share_mode": "custom"}
    ok = TransactionIn(**base, shares=[{"user_id": ME, "amount": "-30"}, {"user_id": JULIA, "amount": "-60"}])
    assert ok.share_mode == "custom"
    for shares, error in [
        ([], "how much is whose"),
        ([{"user_id": ME, "amount": "-30"}, {"user_id": JULIA, "amount": "-50"}], "add up"),
        ([{"user_id": ME, "amount": "-100"}, {"user_id": JULIA, "amount": "10"}], "same way"),
        ([{"user_id": ME, "amount": "-45"}, {"user_id": ME, "amount": "-45"}], "One share"),
    ]:
        with pytest.raises(ValidationError, match=error):
            TransactionIn(**base, shares=shares)
    with pytest.raises(ValidationError, match="only for a custom split"):
        TransactionIn(**{**base, "share_mode": "equal"}, shares=[{"user_id": ME, "amount": "-90"}])


def test_balances_and_who_owes_whom(api: TestClient, fake_db: FakeSupabase) -> None:
    joint, mine = "aaaaaaaa-0000-0000-0000-000000000001", "aaaaaaaa-0000-0000-0000-000000000002"
    fake_db.reply(200, [SHARED])
    fake_db.reply(200, MEMBERS)
    fake_db.reply(200, [
        {"id": "t0", "account_id": joint, "amount": "1000", "paid_by": JULIA, "share_mode": "equal", "transfer_id": None, "shares": []},
        {"id": "t1", "account_id": joint, "amount": -100, "paid_by": None, "share_mode": "equal", "transfer_id": None, "shares": []},
        {"id": "t2", "account_id": mine, "amount": "-20", "paid_by": None, "share_mode": "payer", "transfer_id": None, "shares": []},
        {"id": "t3", "account_id": mine, "amount": "-90", "paid_by": None, "share_mode": "custom", "transfer_id": None,
         "shares": [{"user_id": ME, "amount": "-30"}, {"user_id": JULIA, "amount": "-60"}]},
    ])
    fake_db.reply(200, [{"id": joint, "owner_id": None}, {"id": mine, "owner_id": ME}])
    fake_db.reply(200, [{"from_user_id": JULIA, "to_user_id": ME, "amount": "5"}])
    body = api.get(f"/budget/ledgers/{LEDGER}/balances").json()
    people = {p["name"]: p for p in body["people"]}
    # Franek: paid 110 from his own account, his shares 50 + 20 + 30, got 5 back → +5
    assert {k: people["Franek"][k] for k in ("deposited", "paid", "share", "net")} == {
        "deposited": "0.00", "paid": "110.00", "share": "100.00", "net": "5.00",
    }
    # Julia: deposited 1000, her shares 50 + 60, paid back 5 → +895 (900 is still in the joint account)
    assert {k: people["Julia"][k] for k in ("deposited", "paid", "share", "net")} == {
        "deposited": "1000.00", "paid": "0.00", "share": "110.00", "net": "895.00",
    }
    assert body["unspent_deposits"] == "900.00"
    assert body["debts"] == []  # nobody is behind
    query = fake_db.requests[2].url.params
    assert (query["status"], query["limit"]) == ("eq.actual", "1000")


def test_a_private_budget_has_nothing_to_settle(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{**SHARED, "household_id": None}])
    assert api.get(f"/budget/ledgers/{LEDGER}/balances").status_code == 409


def test_record_a_settlement_between_members(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [SHARED])
    fake_db.reply(200, MEMBERS)
    created = {"id": "66666666-6666-6666-6666-666666666666", "ledger_id": LEDGER, "from_user_id": JULIA, "to_user_id": ME,
               "amount": 15, "date": "2026-03-04", "note": "", "created_at": "2026-03-04T10:00:00+00:00"}
    fake_db.reply(201, [created])
    body = {"from_user_id": JULIA, "to_user_id": ME, "amount": "15", "date": "2026-03-04"}
    response = api.post(f"/budget/ledgers/{LEDGER}/settlements", json=body)
    assert (response.status_code, response.json()["amount"]) == (201, "15.00")
    assert json.loads(fake_db.last.content)["amount"] == "15.00"

    fake_db.reply(200, [SHARED])
    fake_db.reply(200, MEMBERS)
    stranger = {**body, "to_user_id": "00000000-0000-0000-0000-000000000001"}
    assert api.post(f"/budget/ledgers/{LEDGER}/settlements", json=stranger).status_code == 422
    assert api.post(f"/budget/ledgers/{LEDGER}/settlements", json={**body, "to_user_id": JULIA}).status_code == 422
    assert api.post(f"/budget/ledgers/{LEDGER}/settlements", json={**body, "amount": "0"}).status_code == 422
