from decimal import Decimal as D

from app.apps.budget.settle import Move, Settlement, balances, shares_of, simplify

A, B, C = "a", "b", "c"


def test_equal_split_is_exact_and_the_payer_keeps_odd_cents() -> None:
    assert shares_of(Move(D("-100.01"), A), [A, B, C]) == {A: D("-33.35"), B: D("-33.33"), C: D("-33.33")}
    assert sum(shares_of(Move(D("-100.01"), A), [A, B, C]).values()) == D("-100.01")
    assert shares_of(Move(D("-10"), A, "payer"), [A, B]) == {A: D("-10")}
    assert shares_of(Move(D("-10"), A, "custom", {A: D("-2"), B: D("-8")}), [A, B]) == {A: D("-2"), B: D("-8")}


def test_spending_paid_by_one_is_owed_by_the_other() -> None:
    net = balances([Move(D("-100"), A), Move(D("-30"), B)], [], [A, B])
    assert net == {A: D("35.00"), B: D("-35.00")}
    assert simplify(net) == [Settlement(B, A, D("35.00"))]


def test_income_received_by_one_is_shared() -> None:
    assert balances([Move(D("200"), A)], [], [A, B]) == {A: D("-100.00"), B: D("100.00")}


def test_personal_purchases_and_custom_shares() -> None:
    moves = [Move(D("-50"), A, "payer"), Move(D("-90"), A, "custom", {A: D("-30"), B: D("-60")})]
    assert balances(moves, [], [A, B]) == {A: D("60"), B: D("-60")}


def test_settlements_even_things_out() -> None:
    net = balances([Move(D("-100"), A)], [Settlement(B, A, D("50"))], [A, B])
    assert net == {A: D("0.00"), B: D("0.00")}
    assert simplify(net) == []


def test_three_people_need_at_most_two_payments() -> None:
    net = balances([Move(D("-90"), A), Move(D("-30"), C)], [], [A, B, C])
    assert net == {A: D("50.00"), B: D("-40.00"), C: D("-10.00")}
    assert simplify(net) == [Settlement(B, A, D("40.00")), Settlement(C, A, D("10.00"))]


def test_someone_who_left_still_counts_for_what_they_paid() -> None:
    net = balances([Move(D("-40"), C)], [], [A, B])
    assert net == {A: D("-20.00"), B: D("-20.00"), C: D("40")}
