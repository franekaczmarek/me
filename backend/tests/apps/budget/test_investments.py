import pytest
from pydantic import ValidationError

from app.apps.budget.investments import EntryIn, investment_out


@pytest.mark.parametrize(("body", "message"), [
    ({"date": "2026-03-01", "kind": "deposit", "amount": "0"}, "more than zero"),
    ({"date": "2026-03-01", "kind": "fee", "amount": "-5"}, "more than zero"),
    ({"date": "2026-03-01", "kind": "dividend", "amount": "5", "account_id": "55555555-5555-5555-5555-555555555555"}, "Only deposits"),
])
def test_entries_are_checked(body: dict, message: str) -> None:
    with pytest.raises(ValidationError, match=message):
        EntryIn.model_validate(body)


def test_a_value_of_zero_is_allowed() -> None:
    assert EntryIn.model_validate({"date": "2026-03-01", "kind": "value", "amount": "0"}).amount == 0


def test_investment_figures_from_rows() -> None:
    from datetime import date

    rows = [{"date": "2025-01-01", "kind": "deposit", "amount": "1000.00"}, {"date": "2026-01-01", "kind": "value", "amount": "1100"}]
    out = investment_out({"id": "i1", "name": "IKE"}, rows, date(2026, 1, 1))
    assert (str(out["value"]), str(out["gain"]), out["xirr"], out["last_valued"]) == ("1100.00", "100.00", 0.1, date(2026, 1, 1))
