"""Money as exact decimals: two places, never floats. JSON carries it as a string ("-54.20")."""

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Annotated, Any

from pydantic import BeforeValidator, PlainSerializer

CENT = Decimal("0.01")
LIMIT = Decimal("1000000000000")  # numeric(14, 2)


def to_money(value: Any) -> Decimal:
    """Parse "1 234,50", "-54.2", 12 or a database number into a Decimal with two places."""
    if isinstance(value, Decimal):
        number = value
    elif isinstance(value, bool):
        raise ValueError("Not an amount")
    elif isinstance(value, (int, float)):
        number = Decimal(str(value))  # str(): a float's shortest repr, not its binary expansion
    elif isinstance(value, str):
        text = value.strip().replace(" ", "").replace(" ", "").replace(",", ".")
        try:
            number = Decimal(text)
        except InvalidOperation:
            raise ValueError("Not an amount") from None
    else:
        raise ValueError("Not an amount")
    if not number.is_finite():
        raise ValueError("Not an amount")
    if abs(number) >= LIMIT:
        raise ValueError("Amount too large")
    if number != number.quantize(CENT, rounding=ROUND_HALF_UP):
        raise ValueError("Use at most two decimal places")
    return number.quantize(CENT)


Money = Annotated[Decimal, BeforeValidator(to_money), PlainSerializer(lambda d: f"{d:.2f}", return_type=str)]
