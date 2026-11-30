from datetime import date
from decimal import Decimal as D

from app.apps.budget.matching import Row, lonely, match_bills, match_transfers

SAV = "acc-savings"
NAMES = {SAV: "Savings"}


def tx(id_: str, day: str, amount: str, transfer_id: str | None = None, account: str = SAV) -> dict:
    return {"id": id_, "account_id": account, "date": day, "amount": amount, "transfer_id": transfer_id}


def test_the_opposite_amount_in_another_account_within_three_days_is_the_other_side() -> None:
    rows = [Row(0, date(2026, 3, 5), D("-1000.00")), Row(1, date(2026, 3, 5), D("-1000.00")), Row(2, date(2026, 3, 9), D("-50.00"))]
    candidates = [tx("far", "2026-03-12", "1000"), tx("near", "2026-03-06", "1000.00"), tx("sooner", "2026-03-04", "1000"),
                  tx("small", "2026-03-20", "50")]
    result = match_transfers(rows, candidates, NAMES)
    assert result[0].transaction_id in {"near", "sooner"} and result[1].transaction_id in {"near", "sooner"}
    assert result[0].transaction_id != result[1].transaction_id  # each used once
    assert result[0].account_name == "Savings"
    assert 2 not in result  # 11 days apart


def test_a_waiting_one_sided_transfer_is_joined_and_complete_ones_are_left_alone() -> None:
    candidates = lonely([tx("a", "2026-03-05", "1000", "t1"), tx("b", "2026-03-05", "-1000", "t2"), tx("c", "2026-03-05", "1000", "t2")])
    assert [c["id"] for c in candidates] == ["a"]
    result = match_transfers([Row(0, date(2026, 3, 5), D("-1000"))], candidates, NAMES)
    assert result[0].transfer_id == "t1"


def occ(id_: str, due: str, amount: str, name: str = "Rent") -> dict:
    return {"id": id_, "due_date": due, "amount": amount, "recurring": {"name": name, "category_id": "cat-rent"}}


def test_a_payment_matches_its_bill_by_amount_and_date() -> None:
    rows = [Row(0, date(2026, 3, 8), D("-2500.00")), Row(1, date(2026, 3, 9), D("-187.34")), Row(2, date(2026, 3, 30), D("-2500"))]
    bills = [occ("rent-mar", "2026-03-10", "-2500"), occ("gas", "2026-03-15", "-180", "Gas"), occ("rent-apr", "2026-04-10", "-2500")]
    result = match_bills(rows, bills)
    assert (result[0].occurrence_id, result[0].name, result[0].category_id) == ("rent-mar", "Rent", "cat-rent")
    assert result[1].occurrence_id == "gas"  # within 10 % of the expected 180 zł
    assert 2 not in result  # 11 days before April's rent: too early


def test_bills_dont_match_the_wrong_direction_too_different_amounts_or_twice() -> None:
    bills = [occ("salary", "2026-03-10", "8450", "Salary"), occ("rent", "2026-03-10", "-2500")]
    rows = [Row(0, date(2026, 3, 10), D("2500")), Row(1, date(2026, 3, 10), D("-2000")),
            Row(2, date(2026, 3, 10), D("8450")), Row(3, date(2026, 3, 11), D("8450"))]
    result = match_bills(rows, bills)
    assert list(result) == [2]
    assert result[2].occurrence_id == "salary"
