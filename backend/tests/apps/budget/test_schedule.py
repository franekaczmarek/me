from datetime import date

from app.apps.budget.schedule import add_months, due_dates


def days(*args) -> list[date]:
    return list(due_dates(*args))


def test_monthly_keeps_the_day_and_clamps_without_drifting() -> None:
    assert days("monthly", 1, date(2026, 1, 31), None, date(2026, 1, 1), date(2026, 5, 1)) == [
        date(2026, 1, 31), date(2026, 2, 28), date(2026, 3, 31), date(2026, 4, 30),
    ]
    assert add_months(date(2027, 12, 29), 2) == date(2028, 2, 29)  # leap year


def test_every_n_and_window_and_end() -> None:
    assert days("monthly", 3, date(2026, 1, 10), None, date(2026, 3, 1), date(2026, 12, 31)) == [
        date(2026, 4, 10), date(2026, 7, 10), date(2026, 10, 10),
    ]
    assert days("weekly", 2, date(2026, 3, 2), date(2026, 3, 31), date(2026, 1, 1), date(2026, 12, 31)) == [
        date(2026, 3, 2), date(2026, 3, 16), date(2026, 3, 30),
    ]
    assert days("yearly", 1, date(2024, 2, 29), None, date(2025, 1, 1), date(2028, 12, 31)) == [
        date(2025, 2, 28), date(2026, 2, 28), date(2027, 2, 28), date(2028, 2, 29),
    ]


def test_nothing_before_the_start_or_after_the_end() -> None:
    assert days("monthly", 1, date(2026, 6, 1), None, date(2026, 1, 1), date(2026, 5, 31)) == []
    assert days("monthly", 1, date(2026, 1, 1), date(2026, 1, 1), date(2026, 1, 1), date(2026, 12, 31)) == [date(2026, 1, 1)]
