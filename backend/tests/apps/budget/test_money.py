from decimal import Decimal

import pytest
from pydantic import BaseModel, ValidationError

from app.apps.budget.money import Money, to_money


class Box(BaseModel):
    amount: Money


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("12.5", "12.50"),
        ("-54,20", "-54.20"),
        ("1 234,56", "1234.56"),
        ("1 234,56", "1234.56"),
        (12, "12.00"),
        (2500.5, "2500.50"),  # numbers from the database
        (0.1, "0.10"),
        (Decimal("7"), "7.00"),
    ],
)
def test_amounts_parse_to_two_places(raw: object, expected: str) -> None:
    assert str(to_money(raw)) == expected


@pytest.mark.parametrize("raw", ["abc", "", "12.345", "1e400", "NaN", True, None, [1], "1000000000000"])
def test_bad_amounts_are_rejected(raw: object) -> None:
    with pytest.raises(ValueError):
        to_money(raw)


def test_json_carries_money_as_a_string() -> None:
    assert Box(amount="-3,5").model_dump(mode="json") == {"amount": "-3.50"}
    with pytest.raises(ValidationError):
        Box(amount="12.345")
