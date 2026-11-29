import json
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.apps.budget.schemas import TransactionIn, TransferIn
from app.apps.budget.transactions import parse_cursor, search_filter, transfer_rows
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

ME = "11111111-1111-1111-1111-111111111111"
LEDGER = "44444444-4444-4444-4444-444444444444"
ACCOUNT = "55555555-5555-5555-5555-555555555555"
SAVINGS = "66666666-6666-6666-6666-666666666666"
FOOD = "77777777-7777-7777-7777-777777777777"
HOME_CAT = "88888888-8888-8888-8888-888888888888"
TX = "99999999-9999-9999-9999-999999999999"

LEDGER_ROW = {"id": LEDGER, "name": "My budget", "currency": "PLN", "household_id": None, "owner_id": ME}
ACCOUNT_ROW = {
    "id": ACCOUNT, "ledger_id": LEDGER, "name": "Main account", "kind": "checking", "currency": "PLN",
    "opening_balance": 100, "owner_id": None, "archived": False, "position": 0,
}
TX_ROW = {
    "id": TX, "ledger_id": LEDGER, "account_id": ACCOUNT, "date": "2026-03-04", "amount": -54.2,
    "description": "Biedronka", "payee": "", "category_id": FOOD, "paid_by": None, "status": "actual", "notes": "",
    "transfer_id": None, "created_by": ME, "created_at": "2026-03-04T10:00:00+00:00", "splits": [],
}


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token(user_id=ME)}"
    return client


# --- pure rules ----------------------------------------------------------------------------------


def test_splits_must_add_up_and_go_the_same_way() -> None:
    base = {"account_id": ACCOUNT, "date": "2026-03-04", "amount": "-100"}
    ok = TransactionIn(**base, splits=[{"category_id": FOOD, "amount": "-70"}, {"category_id": HOME_CAT, "amount": "-30"}])
    assert sum(s.amount for s in ok.splits) == Decimal("-100.00")
    for splits, error in [
        ([{"amount": "-70"}, {"amount": "-20"}], "add up"),
        ([{"amount": "-120"}, {"amount": "20"}], "same way"),
        ([{"amount": "-100"}], "two parts"),
    ]:
        with pytest.raises(ValidationError, match=error):
            TransactionIn(**base, splits=splits)
    with pytest.raises(ValidationError, match="categories on the parts"):
        TransactionIn(**base, category_id=FOOD, splits=[{"amount": "-70"}, {"amount": "-30"}])
    with pytest.raises(ValidationError, match="zero"):
        TransactionIn(**{**base, "amount": "0"})


def test_transfers_are_two_opposite_rows() -> None:
    body = TransferIn(from_account_id=ACCOUNT, to_account_id=SAVINGS, date="2026-03-04", amount="500")
    out, into = transfer_rows(LEDGER, "t1", body)
    assert (out["account_id"], out["amount"], into["account_id"], into["amount"]) == (ACCOUNT, "-500.00", SAVINGS, "500.00")
    assert out["transfer_id"] == into["transfer_id"] == "t1"
    with pytest.raises(ValidationError):
        TransferIn(from_account_id=ACCOUNT, to_account_id=ACCOUNT, date="2026-03-04", amount="5")
    with pytest.raises(ValidationError):
        TransferIn(from_account_id=ACCOUNT, to_account_id=SAVINGS, date="2026-03-04", amount="-5")


def test_search_drops_filter_syntax() -> None:
    assert search_filter("Biedronka  Kraków") == "or(description.ilike.*Biedronka*Kraków*,payee.ilike.*Biedronka*Kraków*)"
    assert search_filter("a,b(c)") == "or(description.ilike.*a*b*c*,payee.ilike.*a*b*c*)"
    assert search_filter(" ,() ") is None


def test_cursor() -> None:
    assert parse_cursor(f"2026-03-04_{TX}") == ("2026-03-04", TX)
    with pytest.raises(Exception):
        parse_cursor("2026-03-04_x,or(id.gt.0)")


# --- endpoints -----------------------------------------------------------------------------------


def test_budget_requires_a_token(client: TestClient, fake_db: FakeSupabase) -> None:
    assert client.get("/budget/ledgers").status_code == 401


def test_ledgers_make_sure_the_private_one_exists_and_list_it_first(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, LEDGER)
    shared = {**LEDGER_ROW, "id": "11111111-0000-0000-0000-000000000000", "household_id": "33333333-3333-3333-3333-333333333333", "name": "Ours"}
    fake_db.reply(200, [shared, LEDGER_ROW])
    body = api.get("/budget/ledgers").json()
    assert [(b["name"], b["shared"]) for b in body] == [("My budget", False), ("Ours", True)]
    assert fake_db.requests[0].url.path == "/rest/v1/rpc/budget_ensure_private_ledger"


def test_accounts_come_with_balances_as_money_strings(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [ACCOUNT_ROW, {**ACCOUNT_ROW, "id": SAVINGS, "name": "Savings", "opening_balance": 0}])
    fake_db.reply(200, [{"account_id": ACCOUNT, "balance": 45.8}])
    accounts = api.get(f"/budget/ledgers/{LEDGER}/accounts").json()
    assert [(a["name"], a["opening_balance"], a["balance"]) for a in accounts] == [
        ("Main account", "100.00", "45.80"),
        ("Savings", "0.00", "0.00"),
    ]


def test_someone_elses_budget_is_404(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [])  # RLS hides it
    fake_db.reply(200, [])
    fake_db.reply(200, [])
    assert api.get(f"/budget/ledgers/{LEDGER}/accounts").status_code == 404


def test_an_account_with_transactions_is_archived_not_deleted(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(200, [{"id": TX}])
    assert api.delete(f"/budget/accounts/{ACCOUNT}").status_code == 409
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(200, [])
    fake_db.reply(204)
    assert api.delete(f"/budget/accounts/{ACCOUNT}").status_code == 204
    assert fake_db.last.method == "DELETE"


def test_an_account_owner_must_use_the_budget(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    body = {"name": "Julia's card", "owner_id": "22222222-2222-2222-2222-222222222222"}
    assert api.post(f"/budget/ledgers/{LEDGER}/accounts", json=body).status_code == 422


def test_subcategories_hang_under_a_top_level_category_of_the_same_kind(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"parent_id": HOME_CAT, "kind": "expense"}])
    body = {"name": "Deep", "parent_id": FOOD}
    assert "two levels" in api.post(f"/budget/ledgers/{LEDGER}/categories", json=body).json()["detail"]
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"parent_id": None, "kind": "income"}])
    assert "same kind" in api.post(f"/budget/ledgers/{LEDGER}/categories", json=body).json()["detail"]


def test_create_a_split_transaction(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(200, [{"id": FOOD}, {"id": HOME_CAT}])
    fake_db.reply(201, [{"id": TX}])
    fake_db.reply(201)
    fake_db.reply(200, [{**TX_ROW, "category_id": None, "amount": -100}])
    body = {
        "account_id": ACCOUNT, "date": "2026-03-04", "amount": "-100", "description": "Ikea",
        "splits": [{"category_id": FOOD, "amount": "-70"}, {"category_id": HOME_CAT, "amount": "-30", "note": "lamp"}],
    }
    response = api.post(f"/budget/ledgers/{LEDGER}/transactions", json=body)
    assert response.status_code == 201
    created, splits = (json.loads(fake_db.requests[i].content) for i in (3, 4))
    assert (created["amount"], created["ledger_id"], "splits" in created) == ("-100.00", LEDGER, False)
    assert [(s["amount"], s["position"], s["transaction_id"]) for s in splits] == [("-70.00", 0, TX), ("-30.00", 1, TX)]


def test_a_failed_split_removes_the_half_saved_transaction(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(201, [{"id": TX}])
    fake_db.reply(400, {"code": "23514", "message": "check"})
    fake_db.reply(204)
    body = {"account_id": ACCOUNT, "date": "2026-03-04", "amount": "-100", "splits": [{"amount": "-70"}, {"amount": "-30"}]}
    assert api.post(f"/budget/ledgers/{LEDGER}/transactions", json=body).status_code == 422
    assert (fake_db.last.method, fake_db.last.url.params["id"]) == ("DELETE", f"eq.{TX}")


def test_categories_of_another_budget_are_refused(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}])
    fake_db.reply(200, [])
    body = {"account_id": ACCOUNT, "date": "2026-03-04", "amount": "-5", "category_id": FOOD}
    assert api.post(f"/budget/ledgers/{LEDGER}/transactions", json=body).status_code == 422


def test_listing_pages_and_filters(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [TX_ROW, {**TX_ROW, "id": "99999999-9999-9999-9999-999999999998"}])
    params = {"limit": 1, "start": "2026-03-01", "q": "bied", "before": f"2026-03-05_{TX}"}
    page = api.get(f"/budget/ledgers/{LEDGER}/transactions", params=params).json()
    assert [t["amount"] for t in page["items"]] == ["-54.20"]
    assert page["next"] == f"2026-03-04_{TX}"
    sent = fake_db.requests[1].url.params
    assert (sent["limit"], sent["order"]) == ("2", "date.desc,id.desc")
    assert sent["and"] == (
        "(date.gte.2026-03-01,or(description.ilike.*bied*,payee.ilike.*bied*),"
        f"or(date.lt.2026-03-05,and(date.eq.2026-03-05,id.lt.{TX})))"
    )


def test_deleting_a_transfer_deletes_both_sides(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"id": TX, "transfer_id": "t-1"}])
    fake_db.reply(204)
    assert api.delete(f"/budget/transactions/{TX}").status_code == 204
    assert fake_db.last.url.params["transfer_id"] == "eq.t-1"


def test_a_transfer_is_changed_as_a_transfer(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{**TX_ROW, "transfer_id": "00000000-0000-0000-0000-00000000000a", "category_id": None}])
    body = {"account_id": ACCOUNT, "date": "2026-03-04", "amount": "-5"}
    assert api.put(f"/budget/transactions/{TX}", json=body).status_code == 409


def test_create_transfer_saves_both_sides_in_one_request(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, [{"id": ACCOUNT}, {"id": SAVINGS}])
    fake_db.reply(201)

    def sides(request):
        import httpx

        tid = request.url.params["transfer_id"].removeprefix("eq.")
        rows = [
            {**TX_ROW, "id": TX, "amount": -500, "category_id": None, "transfer_id": tid},
            {**TX_ROW, "id": "99999999-9999-9999-9999-999999999998", "account_id": SAVINGS, "amount": 500, "category_id": None, "transfer_id": tid},
        ]
        return httpx.Response(200, json=rows)

    fake_db.reply_with(sides)
    body = {"from_account_id": ACCOUNT, "to_account_id": SAVINGS, "date": "2026-03-04", "amount": "500"}
    transfer = api.post(f"/budget/ledgers/{LEDGER}/transfers", json=body).json()
    assert (transfer["outgoing"]["amount"], transfer["incoming"]["amount"]) == ("-500.00", "500.00")
    assert len(json.loads(fake_db.requests[2].content)) == 2


def test_your_own_budget_cannot_be_deleted_but_a_shared_one_can(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [LEDGER_ROW])
    fake_db.reply(200, LEDGER)
    assert api.delete(f"/budget/ledgers/{LEDGER}").status_code == 409
    shared = {**LEDGER_ROW, "household_id": "33333333-3333-3333-3333-333333333333"}
    fake_db.reply(200, [shared])
    fake_db.reply(204)
    assert api.delete(f"/budget/ledgers/{LEDGER}").status_code == 204
    assert fake_db.last.method == "DELETE"
