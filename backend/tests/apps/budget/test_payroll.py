from datetime import date
from decimal import Decimal as D

from app.apps.budget.payroll import (
    Absence,
    Item,
    Settings,
    easter,
    forecast_year,
    params_for,
    smooth,
    working_days,
)


def salary(amount: str, **kw) -> Item:
    return Item(kind="salary", amount=D(amount), **kw)


def test_params_fall_back_to_nearest_known_year():
    assert params_for(2027).zus_cap == D("300990")
    assert params_for(2030).year == 2027
    assert params_for(2000).year == 2025


def test_easter_and_working_days():
    assert easter(2027) == date(2027, 3, 28)
    assert easter(2026) == date(2026, 4, 5)
    # January 2027: 21 weekdays minus New Year (Fri) and Epiphany (Wed).
    assert working_days(2027, 1) == 19
    # December 2027: 23 weekdays minus 24 (Fri); 25-26 fall on a weekend.
    assert working_days(2027, 12) == 22
    # 261 weekdays minus 8 holidays on weekdays.
    assert sum(working_days(2027, m) for m in range(1, 13)) == 253


def test_plain_salary_matches_a_payslip():
    f = forecast_year(2027, Settings(), [salary("10000")], [])
    jan = f.months[0]
    assert (jan.pension, jan.disability, jan.sickness) == (D("976.00"), D("150.00"), D("245.00"))
    assert jan.health == D("776.61")
    assert jan.tax_base == D("8379")
    assert jan.pit == D("705")
    assert jan.net == D("7147.39")
    assert f.average_net == D("7147.39")
    assert f.settlement == D("0") or abs(f.settlement) <= 6  # rounding only


def test_without_pit2_the_advance_is_higher_and_refunded_in_spring():
    f = forecast_year(2027, Settings(pit2=False), [salary("10000")], [])
    assert f.months[0].pit == D("1005")
    assert f.settlement < D("-3500")


def test_crossing_the_32_percent_bracket_mid_year():
    f = forecast_year(2027, Settings(), [salary("20000")], [])
    assert f.months[0].pit == D("1741")
    assert f.months[0].net == D("13963.78")
    # August: 944 zł left at 12%, the rest at 32%.
    assert f.months[7].pit == D("4954")
    assert f.months[8].pit == D("5143")  # 17 008 × 32% − 300
    assert f.months[0].net > f.months[11].net
    assert f.average_net == (f.net / 12).quantize(D("0.01"))


def test_zus_cap_stops_pension_and_disability():
    f = forecast_year(2027, Settings(), [salary("30000")], [])
    assert f.months[9].pension == D("2928.00")
    nov = f.months[10]
    assert nov.pension == D("96.62")  # 990 zł left under the cap
    assert nov.disability == D("14.85")
    assert nov.sickness == D("735.00")
    assert f.months[11].pension == D("0.00")
    assert f.months[11].net > f.months[9].net


def test_creative_costs_with_standard_costs():
    f = forecast_year(2027, Settings(), [salary("20000", creative_pct=D("80"))], [])
    jan = f.months[0]
    assert jan.creative_costs == D("6903.20")
    assert jan.costs == D("250")
    assert jan.tax_base == D("10105")


def test_creative_costs_stop_at_the_yearly_limit():
    f = forecast_year(2027, Settings(), [salary("40000", creative_pct=D("100"))], [])
    assert f.months[0].creative_costs == D("17258.00")
    assert f.months[0].costs == D("0")
    assert f.months[6].creative_costs == D("16452.00")
    assert f.months[7].creative_costs == D("0.00")
    assert sum(m.creative_costs for m in f.months) == D("120000.00")


def test_ppk_lowers_net_and_raises_the_tax_base():
    plain = forecast_year(2027, Settings(), [salary("10000")], []).months[0]
    ppk = forecast_year(2027, Settings(ppk=True), [salary("10000")], []).months[0]
    assert ppk.ppk_employee == D("200.00")
    assert ppk.ppk_employer == D("150.00")
    assert ppk.tax_base == plain.tax_base + 150
    assert ppk.net == plain.net - D("200.00") - D("18")  # 150 × 12% more tax


def test_unpaid_and_sick_days():
    absences = [Absence(month=1, kind="unpaid", days=2), Absence(month=2, kind="sick", days=3)]
    f = forecast_year(2027, Settings(), [salary("9500")], absences)
    assert f.months[0].gross == D("8500.00")  # 9500 × 2 / 19 working days off
    feb = f.months[1]
    assert feb.gross == D("8550.00")  # 3/30 off
    assert feb.sick_pay == D("655.80")  # 9500 × 0.8629 / 30 × 80% × 3
    assert (feb.pension, feb.disability, feb.sickness) == (D("834.48"), D("128.25"), D("209.48"))
    assert f.months[2].net > feb.net


def test_bonus_raise_and_net_items():
    items = [
        salary("10000", to_month=6),
        salary("12000", from_month=7),
        Item(kind="bonus", amount=D("5000"), months=(3, 12)),
        Item(kind="net", amount=D("500"), from_month=1, to_month=12),
    ]
    f = forecast_year(2027, Settings(), items, [])
    assert f.months[0].gross == D("10000")
    assert f.months[2].gross == D("15000")
    assert f.months[6].gross == D("12000")
    assert f.months[0].other_net == D("500")
    assert f.months[0].net == D("7647.39")


def test_job_change_restarts_the_bracket_and_shows_the_spring_settlement():
    items = [salary("20000", to_month=6, employer="A"), salary("20000", from_month=7, employer="B")]
    f = forecast_year(2027, Settings(), items, [])
    assert all(m.pit == D("1741") for m in f.months)
    # 204 096 zł base: 14 400 + 84 096 × 32% − 3 600; each employer withheld only 12%.
    assert f.annual_pit == D("37711")
    assert f.settlement == D("16819")


def test_no_income_no_tax():
    f = forecast_year(2027, Settings(), [], [])
    assert f.net == 0 and f.annual_pit == 0 and f.settlement == 0


def test_smooth_freezes_early_surplus_and_ends_at_zero():
    f = forecast_year(2027, Settings(), [salary("20000")], [])
    s = smooth([m.net for m in f.months], {})
    assert s.average == f.average_net
    assert s.months[0].to_buffer > 0
    peak = max(s.months, key=lambda m: m.buffer)
    assert peak.month == 7
    assert s.months[11].buffer == 0
    assert s.short_from is None and s.lowest == 0


def test_smooth_uses_actual_pay_and_warns_when_pay_comes_late():
    forecast = [D("8000")] * 11 + [D("20000")]
    s = smooth(forecast, {1: D("7000")})
    assert s.months[0].expected == D("7000") and s.months[0].actual
    assert s.average == D("8916.67")
    assert s.short_from == 1
    assert s.lowest < 0
    assert s.months[11].buffer == 0
