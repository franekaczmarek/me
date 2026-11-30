from datetime import date
from decimal import Decimal as D

from app.apps.budget.loan_schedule import Overpayment, RateChange, Terms, annuity, build, due_date, summarize

MORTGAGE = Terms(principal=D("300000"), rate=D("6"), first_payment=date(2026, 1, 10), months=360)


def test_equal_installments_match_the_annuity_formula() -> None:
    s = build(MORTGAGE)
    assert len(s.installments) == 360
    assert {i.amount for i in s.installments[:-1]} == {D("1798.65")}  # 300 000 at 6 % over 30 years
    first = s.installments[0]
    assert (first.interest, first.principal, first.balance) == (D("1500.00"), D("298.65"), D("299701.35"))
    assert sum(i.principal for i in s.installments) == D("300000")
    assert s.installments[-1].balance == 0
    assert abs(s.installments[-1].amount - D("1798.65")) < 2  # the last one settles the rounding
    assert s.end_date == date(2055, 12, 10)
    assert D("347500") < s.total_interest < D("347530")


def test_decreasing_installments() -> None:
    s = build(Terms(principal=D("120000"), rate=D("6"), first_payment=date(2026, 1, 5), months=120, kind="decreasing"))
    assert (s.installments[0].principal, s.installments[0].interest) == (D("1000.00"), D("600.00"))
    assert s.installments[1].amount == D("1595.00")
    assert s.installments[-1].amount == D("1005.00")
    assert s.total_interest == D("36300.00")  # 600 + 595 + … + 5


def test_zero_rate() -> None:
    s = build(Terms(principal=D("1000"), rate=D("0"), first_payment=date(2026, 1, 1), months=3))
    assert [i.amount for i in s.installments] == [D("333.33"), D("333.33"), D("333.34")]
    assert annuity(D("1000"), D("0"), 4) == D("250.00")


def test_a_rate_change_recalculates_the_rest() -> None:
    terms = Terms(principal=D("100000"), rate=D("6"), first_payment=date(2026, 1, 10), months=120)
    s = build(terms, [RateChange(date(2027, 1, 1), D("8"))])
    before, after = s.installments[11], s.installments[12]
    assert before.rate == D("6") and after.rate == D("8")
    assert after.amount > before.amount
    assert after.amount == annuity(before.balance, D("8") / 1200, 108)
    assert len(s.installments) == 120 and s.installments[-1].balance == 0


def test_overpaying_to_shorten_keeps_the_installment() -> None:
    plain = build(MORTGAGE)
    s = build(MORTGAGE, overpayments=[Overpayment(date(2027, 1, 20), D("50000"), "shorten")])
    assert s.installments[12].amount == D("1798.65")  # Jan 2027 is before the overpayment
    assert s.installments[13].amount == D("1798.65")
    assert s.installments[13].interest == D(str(round((plain.installments[12].balance - 50000) * D("0.005"), 2)))
    assert len(s.installments) < 260
    assert s.total_interest < plain.total_interest - D("100000")


def test_overpaying_to_lower_keeps_the_term() -> None:
    s = build(MORTGAGE, overpayments=[Overpayment(date(2027, 1, 20), D("50000"), "lower")])
    assert len(s.installments) == 360
    assert s.installments[13].amount < D("1500")
    assert s.installments[-1].balance == 0


def test_overpaying_before_the_first_installment_or_too_much() -> None:
    s = build(Terms(principal=D("10000"), rate=D("6"), first_payment=date(2026, 2, 1), months=12),
              overpayments=[Overpayment(date(2026, 1, 15), D("5000"), "shorten")])
    assert s.installments[0].amount == annuity(D("10000"), D("0.005"), 12)
    assert len(s.installments) == 6
    paid_off = build(Terms(principal=D("10000"), rate=D("6"), first_payment=date(2026, 2, 1), months=12),
                     overpayments=[Overpayment(date(2026, 3, 15), D("50000"), "lower")])
    assert len(paid_off.installments) == 2
    assert paid_off.overpaid[0].amount == paid_off.installments[1].balance  # cut to what was left


def test_decreasing_with_overpayment_to_shorten() -> None:
    terms = Terms(principal=D("120000"), rate=D("6"), first_payment=date(2026, 1, 5), months=120, kind="decreasing")
    s = build(terms, overpayments=[Overpayment(date(2026, 1, 6), D("60000"), "shorten")])
    assert s.installments[1].principal == D("1000.00")
    assert len(s.installments) == 60


def test_summary_as_of_today() -> None:
    ops = [Overpayment(date(2026, 6, 1), D("20000"), "shorten")]
    _, summary = summarize(MORTGAGE, [], ops, date(2026, 6, 15))
    assert summary.paid_installments == 6
    assert summary.next and summary.next.date == date(2026, 7, 10)
    assert summary.balance == D("300000") - sum(
        (i.principal for i in build(MORTGAGE, [], ops).installments[:6]), D(0)
    ) - D("20000")
    assert summary.saved > D("50000")
    assert summary.interest_paid + summary.interest_left == build(MORTGAGE, [], ops).total_interest


def test_due_dates_roll_over_years() -> None:
    assert due_date(date(2026, 11, 28), 3, 28) == date(2027, 2, 28)
