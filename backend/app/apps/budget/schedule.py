"""When a recurring bill or income is due (pure).

Months and years keep the day of `starts_on`; a day the month doesn't have becomes its last day
(31st → 30th / 28th), without drifting: the next month is back on the 31st.
"""

import calendar
from collections.abc import Iterator
from datetime import date, timedelta
from typing import Literal

Frequency = Literal["weekly", "monthly", "yearly"]


def add_months(start: date, months: int) -> date:
    month_index = start.month - 1 + months
    year, month = start.year + month_index // 12, month_index % 12 + 1
    return date(year, month, min(start.day, calendar.monthrange(year, month)[1]))


def nth(starts_on: date, frequency: Frequency, every: int, n: int) -> date:
    if frequency == "weekly":
        return starts_on + timedelta(weeks=every * n)
    return add_months(starts_on, (every * n) * (12 if frequency == "yearly" else 1))


def due_dates(
    frequency: Frequency, every: int, starts_on: date, ends_on: date | None, start: date, end: date
) -> Iterator[date]:
    """Due dates between start and end (inclusive), never before starts_on or after ends_on."""
    last = min(end, ends_on) if ends_on else end
    n = 0
    while (day := nth(starts_on, frequency, every, n)) <= last:
        if day >= start:
            yield day
        n += 1
        if n > 10_000:  # weekly for ~200 years: a safety net, never reached in practice
            break
