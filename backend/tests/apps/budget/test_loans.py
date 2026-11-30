from datetime import date
from decimal import Decimal as D

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.apps.budget.loans import LoanIn, OverpaymentIn, loan_out
from app.apps.budget.loan_schedule import Overpayment, Terms, summarize
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

ACCOUNT = "55555555-5555-5555-5555-555555555555"
BASE = {"name": "Mortgage", "principal": "300000", "rate": "6", "first_payment": "2026-01-10", "months": 360, "account_id": ACCOUNT}


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token()}"
    return client


@pytest.mark.parametrize(("change", "message"), [
    ({"principal": "0"}, "The amount borrowed must be more than zero"),
    ({"first_payment": "2026-01-30"}, "Pick a payment day from 1 to 28"),
    ({"rate": "100"}, "less than 100"),
    ({"rate": "5.1234"}, "decimal places"),
    ({"months": 601}, "less than or equal to 600"),
])
def test_loan_terms_are_checked(change: dict, message: str) -> None:
    with pytest.raises(ValidationError, match=message):
        LoanIn.model_validate(BASE | change)


def test_overpayments_must_be_positive() -> None:
    with pytest.raises(ValidationError, match="more than zero"):
        OverpaymentIn.model_validate({"date": "2026-03-01", "amount": "-5", "effect": "shorten"})


def test_the_loan_summary_as_of_today() -> None:
    terms = Terms(principal=D("300000"), rate=D("6"), first_payment=date(2026, 1, 10), months=360)
    ops = [Overpayment(date(2026, 2, 1), D("10000"), "lower")]
    schedule, summary = summarize(terms, [], ops, date(2026, 3, 15))
    out = loan_out({"rate": "6"}, schedule, summary, date(2026, 3, 15))
    assert (out["paid_installments"], out["installments_left"], out["current_rate"]) == (3, 357, 6)
    assert out["next_date"] == date(2026, 4, 10) and out["overpaid"] == 10000
    assert out["saved"] > 0


def test_invalid_loans_are_refused_before_touching_the_database(api: TestClient, fake_db: FakeSupabase) -> None:
    response = api.post("/budget/ledgers/44444444-4444-4444-4444-444444444444/loans", json=BASE | {"months": 0})
    assert response.status_code == 422
    assert fake_db.requests == []
