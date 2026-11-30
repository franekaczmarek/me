from datetime import date
from decimal import Decimal as D

from app.apps.budget.portfolio import Entry, combined_history, figures, history, invested_at, value_at, xirr

IKE = [
    Entry(date(2025, 1, 15), "deposit", D("10000")),
    Entry(date(2025, 6, 30), "value", D("10800")),
    Entry(date(2025, 7, 10), "deposit", D("2000")),
    Entry(date(2025, 8, 1), "dividend", D("150")),
    Entry(date(2025, 9, 1), "fee", D("20")),
    Entry(date(2025, 12, 31), "value", D("13600")),
    Entry(date(2026, 2, 1), "withdrawal", D("1000")),
]


def test_value_is_the_last_valuation_plus_later_flows() -> None:
    assert value_at(IKE, date(2025, 1, 14)) == 0
    assert value_at(IKE, date(2025, 3, 1)) == D("10000")  # no value entered yet: the money put in
    assert value_at(IKE, date(2025, 6, 30)) == D("10800")
    assert value_at(IKE, date(2025, 9, 1)) == D("10800") + 2000 + 150 - 20
    assert value_at(IKE, date(2026, 3, 1)) == D("12600")


def test_a_valuation_includes_flows_of_its_own_day() -> None:
    same_day = [Entry(date(2025, 1, 1), "deposit", D("100")), Entry(date(2025, 1, 1), "value", D("100"))]
    assert value_at(same_day, date(2025, 1, 1)) == D("100")


def test_figures() -> None:
    f = figures(IKE, date(2026, 3, 1))
    assert (f.value, f.invested, f.gain) == (D("12600"), D("11000"), D("1600"))
    assert f.return_rate == D("0.1455")
    assert (f.income, f.fees, f.last_valued) == (D("150"), D("20"), date(2025, 12, 31))
    assert f.xirr is not None and 0.10 < f.xirr < 0.15


def test_xirr_matches_a_known_case() -> None:
    # 1000 in, 1100 back exactly a year (365 days) later: 10 %.
    assert xirr([(date(2025, 1, 1), D("-1000")), (date(2026, 1, 1), D("1100"))]) == 0.1
    assert xirr([(date(2025, 1, 1), D("-1000")), (date(2026, 1, 1), D("500"))]) == -0.5
    assert xirr([(date(2025, 1, 1), D("-1000"))]) is None
    assert xirr([(date(2025, 1, 1), D("1000")), (date(2026, 1, 1), D("500"))]) is None


def test_no_yearly_return_for_a_few_days_or_without_deposits() -> None:
    fresh = [Entry(date(2026, 2, 20), "deposit", D("500")), Entry(date(2026, 2, 25), "value", D("520"))]
    assert figures(fresh, date(2026, 3, 1)).xirr is None
    only_value = [Entry(date(2025, 1, 1), "value", D("5000"))]
    f = figures(only_value, date(2026, 1, 1))
    assert (f.value, f.invested, f.return_rate, f.xirr) == (D("5000"), 0, None, None)


def test_history_by_month_end_up_to_today() -> None:
    points = history(IKE, date(2025, 4, 10))
    assert [p.date for p in points] == [date(2025, 1, 31), date(2025, 2, 28), date(2025, 3, 31), date(2025, 4, 10)]
    assert points[0].value == points[0].invested == D("10000")
    assert history([], date(2025, 1, 1)) == []
    assert [p.date for p in history([Entry(date(2025, 4, 2), "deposit", D("1"))], date(2025, 4, 10))] == [date(2025, 4, 2), date(2025, 4, 10)]


def test_combined_history_adds_investments_up() -> None:
    deposit = [Entry(date(2025, 3, 1), "deposit", D("5000")), Entry(date(2025, 3, 31), "interest", D("20"))]
    points = combined_history([IKE, deposit], date(2025, 3, 31))
    assert points[-1] == type(points[-1])(date(2025, 3, 31), D("15020"), D("15000"))
    assert invested_at(deposit, date(2025, 2, 1)) == 0
