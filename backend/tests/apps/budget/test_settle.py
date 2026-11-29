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


# --- joint accounts ----------------------------------------------------------------------------

from app.apps.budget.settle import Deposit, from_transactions, standings  # noqa: E402

JOINT, A_OWN, B_OWN = "joint", "a-own", "b-own"
OWNERS = {JOINT: None, A_OWN: A, B_OWN: B}


def test_deposits_and_joint_spending_split_in_half() -> None:
    moves = [Move(D("-4000"), None)]  # spent from the joint account
    deposits = [Deposit(A, D("3000")), Deposit(B, D("2000"))]
    s = standings(moves, deposits, [], [A, B])
    assert (s[A].deposited, s[A].share, s[A].net) == (D("3000"), D("2000.00"), D("1000.00"))
    assert (s[B].deposited, s[B].share, s[B].net) == (D("2000"), D("2000.00"), D("0.00"))
    # 1000 left in the joint account is A's: nobody owes anybody yet.
    assert simplify({u: x.net for u, x in s.items()}) == []


def test_whoever_put_in_less_than_their_share_is_behind() -> None:
    net = balances([Move(D("-5000"), None)], [], [A, B], [Deposit(A, D("3000")), Deposit(B, D("2000"))])
    assert net == {A: D("500.00"), B: D("-500.00")}
    assert simplify(net) == [Settlement(B, A, D("500.00"))]


def test_joint_spending_uneven_cents_go_to_the_first_member() -> None:
    assert shares_of(Move(D("-0.03"), None), [B, A]) == {A: D("-0.02"), B: D("-0.01")}


def test_rows_become_deposits_and_moves() -> None:
    rows = [
        {"account_id": JOINT, "amount": "3000", "paid_by": A},  # A deposits
        {"account_id": JOINT, "amount": "500", "paid_by": None},  # e.g. interest: shared income
        {"account_id": JOINT, "amount": "-120", "paid_by": None, "share_mode": "equal"},  # joint spending
        {"account_id": B_OWN, "amount": "-80", "paid_by": None},  # B's own account: B paid
        {"account_id": A_OWN, "amount": "-1000", "transfer_id": "t1"},  # A moves money to the joint account
        {"account_id": JOINT, "amount": "1000", "transfer_id": "t1"},
        {"account_id": JOINT, "amount": "-200", "transfer_id": "t2"},  # B takes some out
        {"account_id": B_OWN, "amount": "200", "transfer_id": "t2"},
        {"account_id": A_OWN, "amount": "-50", "transfer_id": "t3"},  # A to... A: nothing between people
        {"account_id": A_OWN, "amount": "50", "transfer_id": "t3"},
    ]
    moves, deposits = from_transactions(rows, OWNERS)
    assert deposits == [Deposit(A, D("3000.00")), Deposit(A, D("1000.00")), Deposit(B, D("-200.00"))]
    assert moves == [Move(D("500.00"), None), Move(D("-120.00"), None, "equal"), Move(D("-80.00"), B)]
