"""Net pay forecast for a Polish employment contract (umowa o pracę), month by month (pure).

Per month and employer: social contributions (pension 9.76% and disability 1.5% only up to the yearly
30× cap, counted over the whole year; sickness 2.45%), health 9% of (gross − social), costs (250 zł or
300 zł a month, and 50% "autorskie" costs on the creative share after its social contributions, at most
120 000 zł a year), PPK (the employee's part is deducted; the employer's part is taxable income), and the
PIT advance: 12% of the tax base, 32% of the part above 120 000 zł counted from the start of the year
by that employer, minus 300 zł with PIT-2. Rounding: contributions to the grosz, the tax base and the
advance to the złoty.

Absences: unpaid days lower the salary by salary × days / working days; sick days lower it by 1/30 a day
and add sick pay = 80% of (salary − 13.71%) / 30 a day, which carries no social contributions.
`net` items are money received net (no tax). The yearly settlement compares the tax on the whole year's
base (−3 600 zł) with the advances withheld: different employers each start their 120 000 zł again.

`smooth` turns the 12 months into a steady spendable amount: the average, with the surplus of good
months frozen for the weaker ones later in the year.
"""

from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

CENT = Decimal("0.01")
ZLOTY = Decimal("1")
ZERO = Decimal("0.00")
MONTHS = range(1, 13)

ItemKind = Literal["salary", "bonus", "net"]
AbsenceKind = Literal["sick", "unpaid"]


@dataclass(frozen=True)
class TaxParams:
    year: int
    #: Yearly cap of the pension/disability contribution base (30× the forecast average wage).
    zus_cap: Decimal
    pension: Decimal = Decimal("0.0976")
    disability: Decimal = Decimal("0.015")
    sickness: Decimal = Decimal("0.0245")
    health: Decimal = Decimal("0.09")
    pit_low: Decimal = Decimal("0.12")
    pit_high: Decimal = Decimal("0.32")
    bracket: Decimal = Decimal("120000")
    reduction_month: Decimal = Decimal("300")
    kup: Decimal = Decimal("250")
    kup_raised: Decimal = Decimal("300")
    creative_rate: Decimal = Decimal("0.5")
    creative_limit: Decimal = Decimal("120000")
    sick_rate: Decimal = Decimal("0.8")


TAX_PARAMS = {
    2025: TaxParams(2025, zus_cap=Decimal("260190")),
    2026: TaxParams(2026, zus_cap=Decimal("282600")),
    # M.P. 2026 poz. 1098: 30 × 10 033 zł.
    2027: TaxParams(2027, zus_cap=Decimal("300990")),
}


def params_for(year: int) -> TaxParams:
    """The year's parameters, else the nearest known year's (reported back as `params_year`)."""
    if year in TAX_PARAMS:
        return TAX_PARAMS[year]
    known = sorted(TAX_PARAMS)
    earlier = [y for y in known if y < year]
    return TAX_PARAMS[earlier[-1] if earlier else known[0]]


def cents(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def zloty(value: Decimal) -> Decimal:
    return value.quantize(ZLOTY, rounding=ROUND_HALF_UP)


def easter(year: int) -> date:
    """Gregorian Easter Sunday (anonymous algorithm)."""
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    m = (32 + 2 * e + 2 * i - h - k) % 7
    n = (a + 11 * h + 22 * m) // 451
    month = (h + m - 7 * n + 114) // 31
    day = (h + m - 7 * n + 114) % 31 + 1
    return date(year, month, day)


def holidays(year: int) -> set[date]:
    """Polish public holidays (Christmas Eve is a day off from 2025)."""
    sunday = easter(year)
    fixed = [(1, 1), (1, 6), (5, 1), (5, 3), (8, 15), (11, 1), (11, 11), (12, 25), (12, 26)]
    if year >= 2025:
        fixed.append((12, 24))
    days = {date(year, m, d) for m, d in fixed}
    days |= {sunday, sunday + timedelta(days=1), sunday + timedelta(days=49), sunday + timedelta(days=60)}
    return days


def working_days(year: int, month: int) -> int:
    off = holidays(year)
    day = date(year, month, 1)
    count = 0
    while day.month == month:
        if day.weekday() < 5 and day not in off:
            count += 1
        day += timedelta(days=1)
    return count


@dataclass(frozen=True)
class Settings:
    pit2: bool = True
    kup_raised: bool = False
    ppk: bool = False
    #: Percent of the gross (e.g. 2 = 2%).
    ppk_employee_pct: Decimal = Decimal("2")
    ppk_employer_pct: Decimal = Decimal("1.5")


@dataclass(frozen=True)
class Item:
    kind: ItemKind
    #: Gross a month (salary), gross once (bonus) or net (net).
    amount: Decimal
    from_month: int = 1
    to_month: int = 12
    #: Months a bonus is paid (a salary or net item uses from–to instead when this is empty).
    months: tuple[int, ...] = ()
    #: Share of the pay that is creative work (autorskie koszty), 0–100.
    creative_pct: Decimal = Decimal("0")
    #: Items of the same employer share the PIT bracket counter; a job change = another employer.
    employer: str = ""

    def paid_in(self, month: int) -> bool:
        if self.months:
            return month in self.months
        if self.kind == "bonus":
            return month == self.from_month
        return self.from_month <= month <= self.to_month


@dataclass(frozen=True)
class Absence:
    month: int
    kind: AbsenceKind
    days: int


@dataclass
class MonthPay:
    month: int
    #: Salary and bonuses after absences (the contribution base), without sick pay.
    gross: Decimal = ZERO
    sick_pay: Decimal = ZERO
    pension: Decimal = ZERO
    disability: Decimal = ZERO
    sickness: Decimal = ZERO
    health: Decimal = ZERO
    costs: Decimal = ZERO
    creative_costs: Decimal = ZERO
    ppk_employee: Decimal = ZERO
    ppk_employer: Decimal = ZERO
    tax_base: Decimal = ZERO
    pit: Decimal = ZERO
    #: Money received net (`net` items).
    other_net: Decimal = ZERO
    net: Decimal = ZERO
    working_days: int = 0

    @property
    def social(self) -> Decimal:
        return self.pension + self.disability + self.sickness


@dataclass
class YearForecast:
    year: int
    params_year: int
    months: list[MonthPay]
    gross: Decimal
    net: Decimal
    average_net: Decimal
    pit_advances: Decimal
    #: Tax due for the whole year (PIT-37), from the summed tax bases.
    annual_pit: Decimal
    #: annual_pit − advances: positive = to pay next spring, negative = refund.
    settlement: Decimal


def scale_tax(base: Decimal, p: TaxParams) -> Decimal:
    low = min(base, p.bracket)
    return low * p.pit_low + max(base - p.bracket, ZERO) * p.pit_high


@dataclass
class _Counters:
    zus: Decimal = ZERO
    creative: Decimal = ZERO
    tax_base: dict[str, Decimal] = field(default_factory=dict)


def _absence_days(absences: list[Absence], month: int, kind: AbsenceKind) -> int:
    return sum(a.days for a in absences if a.month == month and a.kind == kind)


def forecast_year(year: int, settings: Settings, items: list[Item], absences: list[Absence]) -> YearForecast:
    p = params_for(year)
    c = _Counters()
    months: list[MonthPay] = []
    for m in MONTHS:
        pay = MonthPay(month=m, working_days=working_days(year, m))
        unpaid = _absence_days(absences, m, "unpaid")
        sick = _absence_days(absences, m, "sick")
        employers = sorted({i.employer for i in items if i.kind != "net" and i.paid_in(m)})
        pit2_used = False
        for employer in employers:
            mine = [i for i in items if i.employer == employer and i.kind != "net" and i.paid_in(m)]
            gross = creative = sick_pay = ZERO
            salaried = False
            for item in mine:
                if item.kind == "salary":
                    salaried = True
                    cut = item.amount * unpaid / pay.working_days + item.amount * sick / 30
                    paid = max(cents(item.amount - cut), ZERO)
                    sick_pay += cents(item.amount * (1 - p.pension - p.disability - p.sickness) / 30 * p.sick_rate * sick)
                else:
                    paid = item.amount
                gross += paid
                creative += cents(paid * item.creative_pct / 100)
            capped = min(gross, max(p.zus_cap - c.zus, ZERO))
            c.zus += gross
            pension, disability, sickness = cents(capped * p.pension), cents(capped * p.disability), cents(gross * p.sickness)
            social = pension + disability + sickness
            health = cents((gross + sick_pay - social) * p.health)
            ppk_employee = cents(gross * settings.ppk_employee_pct / 100) if settings.ppk else ZERO
            ppk_employer = cents(gross * settings.ppk_employer_pct / 100) if settings.ppk else ZERO
            income = gross + sick_pay + ppk_employer
            creative_costs = ZERO
            if creative > 0 and gross > 0:
                creative_social = social * creative / gross
                creative_costs = cents(min(max(creative - creative_social, ZERO) * p.creative_rate, max(p.creative_limit - c.creative, ZERO)))
                c.creative += creative_costs
            costs = ZERO
            if salaried and creative < gross:
                costs = min(p.kup_raised if settings.kup_raised else p.kup, max(income - social - creative_costs, ZERO))
            tax_base = max(zloty(income - social - costs - creative_costs), ZERO)
            before = c.tax_base.get(employer, ZERO)
            c.tax_base[employer] = before + tax_base
            low = max(min(tax_base, p.bracket - before), ZERO)
            tax = low * p.pit_low + (tax_base - low) * p.pit_high
            if settings.pit2 and salaried and not pit2_used:
                tax -= p.reduction_month
                pit2_used = True
            pit = max(zloty(tax), ZERO)

            pay.gross += gross
            pay.sick_pay += sick_pay
            pay.pension += pension
            pay.disability += disability
            pay.sickness += sickness
            pay.health += health
            pay.costs += costs
            pay.creative_costs += creative_costs
            pay.ppk_employee += ppk_employee
            pay.ppk_employer += ppk_employer
            pay.tax_base += tax_base
            pay.pit += pit
        pay.other_net = sum((i.amount for i in items if i.kind == "net" and i.paid_in(m)), ZERO)
        pay.net = pay.gross + pay.sick_pay - pay.social - pay.health - pay.pit - pay.ppk_employee + pay.other_net
        months.append(pay)

    total_base = sum((x.tax_base for x in months), ZERO)
    has_pay = any(x.gross + x.sick_pay > 0 for x in months)
    annual = max(zloty(scale_tax(total_base, p) - p.reduction_month * 12), ZERO) if has_pay else ZERO
    advances = sum((x.pit for x in months), ZERO)
    net = sum((x.net for x in months), ZERO)
    return YearForecast(
        year=year,
        params_year=p.year,
        months=months,
        gross=sum((x.gross + x.sick_pay for x in months), ZERO),
        net=net,
        average_net=cents(net / 12),
        pit_advances=advances,
        annual_pit=annual,
        settlement=annual - advances,
    )


@dataclass
class BufferMonth:
    month: int
    #: Actual pay where known, else the forecast.
    expected: Decimal
    actual: bool
    #: expected − average: positive = frozen, negative = taken from the buffer.
    to_buffer: Decimal
    #: Frozen money after this month.
    buffer: Decimal


@dataclass
class Smoothing:
    #: What can be spent every month.
    average: Decimal
    months: list[BufferMonth]
    #: First month whose buffer would be below zero (pay comes later than it is spent), if any.
    short_from: int | None
    #: The lowest buffer balance of the year (negative = money missing at that point).
    lowest: Decimal


def smooth(forecast: list[Decimal], actual: dict[int, Decimal]) -> Smoothing:
    """Average of the year (actual pay where known, else forecast) and the frozen buffer month by month.

    The buffer ends the year at zero (up to the last grosz, which December absorbs)."""
    expected = [actual.get(m, forecast[m - 1]) for m in MONTHS]
    average = cents(sum(expected, ZERO) / 12)
    rows: list[BufferMonth] = []
    buffer = ZERO
    short_from: int | None = None
    lowest = ZERO
    for m in MONTHS:
        to_buffer = expected[m - 1] - average
        if m == 12:
            to_buffer = -buffer  # rounding leftovers
        buffer += to_buffer
        if buffer < 0 and short_from is None:
            short_from = m
        lowest = min(lowest, buffer)
        rows.append(BufferMonth(month=m, expected=expected[m - 1], actual=m in actual, to_buffer=to_buffer, buffer=buffer))
    return Smoothing(average=average, months=rows, short_from=short_from, lowest=lowest)
