"""Investment figures (pure): value, money put in, gain, yearly return (XIRR) and value over time.

An investment is a list of entries: deposits and withdrawals (money in/out), dividends and interest
(earned, kept inside), fees (taken out), and values entered by hand. Its value on a day is the last
value entered on or before that day plus the flows after it; with no value entered yet, it's the
flows themselves. A value is taken as of the end of its day (it already includes that day's flows).
"""

import calendar
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Literal

Kind = Literal["deposit", "withdrawal", "dividend", "interest", "fee", "value"]
#: How each flow changes the value (a value entry resets it).
EFFECT = {"deposit": 1, "withdrawal": -1, "dividend": 1, "interest": 1, "fee": -1}
MIN_XIRR_DAYS = 30


@dataclass(frozen=True)
class Entry:
    date: date
    kind: Kind
    amount: Decimal


@dataclass(frozen=True)
class Point:
    date: date
    value: Decimal
    invested: Decimal


@dataclass(frozen=True)
class Figures:
    value: Decimal
    #: Deposits − withdrawals.
    invested: Decimal
    gain: Decimal
    #: gain / invested, or None when nothing is invested.
    return_rate: Decimal | None
    #: Yearly return over the whole time (None when too short or it can't be worked out).
    xirr: float | None
    #: Dividends + interest.
    income: Decimal
    fees: Decimal
    last_valued: date | None


def value_at(entries: list[Entry], day: date) -> Decimal:
    upto = sorted((e for e in entries if e.date <= day), key=lambda e: e.date)
    values = [e for e in upto if e.kind == "value"]
    base = values[-1] if values else None
    total = base.amount if base else Decimal(0)
    for e in upto:
        if e.kind != "value" and (base is None or e.date > base.date):
            total += EFFECT[e.kind] * e.amount
    return total


def invested_at(entries: list[Entry], day: date) -> Decimal:
    return sum((EFFECT[e.kind] * e.amount for e in entries if e.date <= day and e.kind in ("deposit", "withdrawal")), Decimal(0))


def xirr(flows: list[tuple[date, Decimal]]) -> float | None:
    """The yearly rate r with Σ amount / (1 + r)^(days / 365) = 0 (money in negative, out positive)."""
    flows = [(d, float(a)) for d, a in flows if a != 0]
    if len(flows) < 2 or all(a > 0 for _, a in flows) or all(a < 0 for _, a in flows):
        return None
    start = min(d for d, _ in flows)

    def npv(rate: float) -> float:
        return sum(a / (1 + rate) ** ((d - start).days / 365) for d, a in flows)

    low, high = -0.9999, 1.0
    while npv(high) > 0 and high < 1e6:
        high *= 2
    if npv(low) * npv(high) > 0:
        return None
    for _ in range(200):
        mid = (low + high) / 2
        if npv(low) * npv(mid) <= 0:
            high = mid
        else:
            low = mid
        if high - low < 1e-10:
            break
    return round((low + high) / 2, 6)


def figures(entries: list[Entry], today: date) -> Figures:
    value = value_at(entries, today)
    invested = invested_at(entries, today)
    gain = value - invested
    past = [e for e in entries if e.date <= today]
    flows = [(e.date, -EFFECT[e.kind] * e.amount) for e in past if e.kind in ("deposit", "withdrawal")]
    first = min((d for d, _ in flows), default=None)
    rate = xirr([*flows, (today, value)]) if first and (today - first).days >= MIN_XIRR_DAYS else None
    valued = [e.date for e in past if e.kind == "value"]
    return Figures(
        value=value, invested=invested, gain=gain,
        return_rate=(gain / invested).quantize(Decimal("0.0001")) if invested > 0 else None,
        xirr=rate,
        income=sum((e.amount for e in past if e.kind in ("dividend", "interest")), Decimal(0)),
        fees=sum((e.amount for e in past if e.kind == "fee"), Decimal(0)),
        last_valued=max(valued) if valued else None,
    )


def month_ends(start: date, end: date) -> list[date]:
    days = []
    year, month = start.year, start.month
    while True:
        last = date(year, month, calendar.monthrange(year, month)[1])
        if last >= end:
            days.append(end)
            return days
        days.append(last)
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)


def history(entries: list[Entry], today: date) -> list[Point]:
    """Value and money put in at the end of each month since the first entry, and today."""
    past = [e for e in entries if e.date <= today]
    if not past:
        return []
    start = min(e.date for e in past)
    days = month_ends(start, today)
    if len(days) == 1 and start < today:
        days = [start, today]
    return [Point(d, value_at(past, d), invested_at(past, d)) for d in days]


def combined_history(groups: list[list[Entry]], today: date) -> list[Point]:
    """The same for several investments together."""
    every = [e for g in groups for e in g if e.date <= today]
    if not every:
        return []
    days = month_ends(min(e.date for e in every), today)
    return [
        Point(d, sum((value_at(g, d) for g in groups), Decimal(0)), sum((invested_at(g, d) for g in groups), Decimal(0)))
        for d in days
    ]

