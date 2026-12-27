import pytest
from fastapi.testclient import TestClient

from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

RENT = "11111111-1111-1111-1111-111111111111"
PAY = "22222222-2222-2222-2222-222222222222"
RANGE = {"start": "2027-01-01", "end": "2027-01-31"}


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token()}"
    return client


def test_bills_of_all_budgets_on_their_due_dates(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [
        {"id": RENT, "ledger_id": "ours", "due_date": "2027-01-05", "amount": -2500, "status": "planned", "recurring": {"name": "Rent"}},
        {"id": PAY, "ledger_id": "mine", "due_date": "2027-01-10", "amount": 7000.5, "status": "paid", "recurring": {"name": "Salary"}},
    ])
    fake_db.reply(200, [
        {"id": "ours", "name": "Home", "currency": "PLN", "household_id": "h"},
        {"id": "mine", "name": "Mine", "currency": "EUR", "household_id": None},
    ])
    rent, pay = api.get("/calendar/bills", params=RANGE).json()
    assert rent == {"id": RENT, "name": "Rent", "due_date": "2027-01-05", "amount": "-2500.00", "currency": "PLN",
                    "status": "planned", "ledger_name": "Home", "shared": True}
    assert (pay["amount"], pay["currency"], pay["status"], pay["shared"]) == ("7000.50", "EUR", "paid", False)
    assert fake_db.requests[0].url.params["status"] == "neq.skipped"


@pytest.mark.parametrize("bad", [{"end": "2026-12-01"}, {"end": "2030-01-01"}])
def test_the_range_is_limited(api: TestClient, fake_db: FakeSupabase, bad: dict) -> None:
    assert api.get("/calendar/bills", params=RANGE | bad).status_code == 422
    assert fake_db.requests == []
