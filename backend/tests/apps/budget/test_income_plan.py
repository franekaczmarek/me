from datetime import date
from decimal import Decimal as D

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.apps.budget.income_plan import ItemIn, absences_of, actual_pay, build_plan, contribution_amount, on_absences_changed, pay_categories
from app.apps.budget.payroll import Absence
from app.apps.tasks.public import Absence as Leave
from app.core.supabase import Supabase
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

LEDGER = "44444444-4444-4444-4444-444444444444"
SALARY = {"id": "11111111-1111-1111-1111-111111111111", "kind": "salary", "label": "Job", "amount": 10000, "from_month": 1, "to_month": 12, "months": [],
          "creative_pct": 0, "employer": "", "position": 0}


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token()}"
    return client


@pytest.mark.parametrize(("body", "message"), [
    ({"kind": "salary", "amount": "0"}, "more than zero"),
    ({"kind": "salary", "amount": "100", "from_month": 7, "to_month": 3}, "first month"),
    ({"kind": "net", "amount": "100", "creative_pct": 50}, "no tax costs"),
    ({"kind": "bonus", "amount": "100", "months": [13]}, "less than or equal"),
])
def test_items_are_checked(body: dict, message: str) -> None:
    with pytest.raises(ValidationError, match=message):
        ItemIn.model_validate(body)


def test_bonus_months_are_sorted_and_unique() -> None:
    assert ItemIn.model_validate({"kind": "bonus", "amount": "1", "months": [12, 3, 3]}).months == [3, 12]


def test_pay_categories_default_to_salary_with_subcategories() -> None:
    cats = [
        {"id": "s", "parent_id": None, "name": "Salary", "kind": "income"},
        {"id": "s1", "parent_id": "s", "name": "Bonus", "kind": "income"},
        {"id": "o", "parent_id": None, "name": "Other income", "kind": "income"},
        {"id": "f", "parent_id": None, "name": "Food", "kind": "expense"},
    ]
    assert pay_categories(cats, []) == ["s", "s1"]
    assert pay_categories(cats, ["o"]) == ["o"]


def test_actual_pay_only_counts_months_so_far() -> None:
    rows = [
        {"date": "2027-01-10", "amount": 7000}, {"date": "2027-01-28", "amount": 200},
        {"date": "2027-02-10", "amount": 7100}, {"date": "2027-03-10", "amount": 7000}, {"date": "2026-12-10", "amount": 1},
    ]
    assert actual_pay(rows, 2027, date(2027, 2, 20)) == {1: D("7200.00"), 2: D("7100.00")}


def test_build_plan_uses_actual_pay_and_keeps_the_buffer_at_zero_in_december() -> None:
    plan = {"id": "p", "year": 2027, "pit2": True, "kup_raised": False, "ppk": False, "ppk_employee_pct": 2, "ppk_employer_pct": 1.5,
            "income_category_ids": [], "buffer_account_id": None, "items": [SALARY | {"amount": 20000}], "absences": []}
    out = build_plan(2027, date(2027, 2, 5), plan, [{"date": "2027-01-10", "amount": 14000}],
                     [{"ledger_id": LEDGER, "percent": 50, "monthly": 1, "ledger": {"name": "Ours"}}],
                     {"id": "22222222-2222-2222-2222-222222222222", "name": "Tax buffer", "balance": 100})
    assert out.exists and out.params_year == 2027
    assert out.months[0].actual == D("14000.00") and out.months[0].expected == D("14000.00")
    assert out.months[1].actual is None and out.months[1].expected == out.months[1].net
    assert out.net == sum(m.expected for m in out.months)
    assert out.average == (out.net / 12).quantize(D("0.01"))
    assert out.months[11].buffer == 0
    assert out.months[0].to_buffer > 0
    assert out.buffer is not None and out.buffer.planned == out.months[0].buffer
    assert out.spendable == out.average - D("1")


def test_an_empty_plan_has_defaults() -> None:
    out = build_plan(2027, date(2026, 12, 22), None, [], [], None)
    assert not out.exists and out.settings.pit2 and out.net == 0 and out.buffer is None


def test_contribution_amount() -> None:
    assert contribution_amount(D("9876.55"), D("60")) == D("5925.93")


def test_get_reads_the_plan_and_my_private_budget(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(body=[{"id": "p", "year": 2027, "pit2": True, "kup_raised": False, "ppk": False, "ppk_employee_pct": 2,
                         "ppk_employer_pct": 1.5, "income_category_ids": [], "buffer_account_id": None, "items": [SALARY], "absences": []}])
    fake_db.reply(body=[{"id": LEDGER, "name": "Mine", "currency": "PLN", "household_id": None, "owner_id": LEDGER}])
    fake_db.reply(body=[])  # contributions
    fake_db.reply(body=[])  # leave in the calendar
    fake_db.reply(body=[{"id": "s", "parent_id": None, "name": "Salary", "kind": "income", "ledger_id": LEDGER, "color": "#000",
                         "archived": False, "position": 0}])
    fake_db.reply(body=[{"date": "2027-01-10", "amount": 7000}])
    response = api.get("/budget/income-plans/2027", params={"today": "2027-01-20"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["months"][0]["actual"] == "7000.00"
    assert body["months"][1]["net"] == "7147.39"
    assert "category_id=in.%28s%29" in str(fake_db.requests[5].url)


def test_contributions_only_go_to_shared_budgets(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(body=[{"id": LEDGER, "name": "Mine", "currency": "PLN", "household_id": None, "owner_id": LEDGER}])
    response = api.put(f"/budget/ledgers/{LEDGER}/years/2027/contribution", json={"percent": 50})
    assert response.status_code == 422


def test_bad_settings_are_refused(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(body=[{"id": LEDGER, "name": "Mine", "currency": "PLN", "household_id": None, "owner_id": LEDGER}])
    fake_db.reply(body=[{"id": "s"}])
    response = api.put("/budget/income-plans/2027", json={"income_category_ids": ["55555555-5555-5555-5555-555555555555"]})
    assert response.status_code == 422
    assert "income categories" in response.json()["detail"]


def leave(start: date, end: date, kind: str) -> Leave:
    return Leave(id="99999999-9999-9999-9999-999999999999", start=start, end=end, kind=kind, label="")


def test_calendar_leave_counts_sick_calendar_days_and_unpaid_working_days() -> None:
    found = [
        leave(date(2026, 12, 30), date(2027, 1, 4), "sick"),  # 1–4 January, weekend included
        leave(date(2027, 1, 4), date(2027, 1, 10), "unpaid"),  # the 4th is sick, the 6th a holiday, then a weekend
        leave(date(2027, 2, 1), date(2027, 2, 5), "day_off"),  # paid leave changes nothing
    ]
    assert absences_of(found, 2027) == [Absence(1, "sick", 4), Absence(1, "unpaid", 3)]


def test_calendar_leave_lowers_the_pay_next_to_older_entries() -> None:
    plan = {"id": "p", "year": 2027, "pit2": True, "kup_raised": False, "ppk": False, "ppk_employee_pct": 2, "ppk_employer_pct": 1.5,
            "income_category_ids": [], "buffer_account_id": None, "items": [SALARY], "absences": [{"month": 3, "kind": "sick", "days": 2}]}
    out = build_plan(2027, date(2026, 12, 22), plan, [], [], None, [leave(date(2027, 3, 1), date(2027, 3, 1), "sick"),
                                                                    leave(date(2027, 4, 1), date(2027, 4, 1), "day_off")])
    assert out.months[2].gross == D("9000.00")  # 3 sick days of 30
    assert [a.days for a in out.absences] == [2]
    assert [(a.start_date, a.kind) for a in out.days_off] == [(date(2027, 3, 1), "sick")]


def test_leave_added_in_budget_goes_to_the_calendar(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(201, [{"id": LEDGER}])
    body = {"start_date": "2027-03-01", "end_date": "2027-03-03", "kind": "sick"}
    assert api.post("/budget/income-plans/2027/days-off", json=body).status_code == 201
    assert fake_db.requests[0].url.path == "/rest/v1/calendar_days_off"
    bad = body | {"end_date": "2027-02-01"}
    assert api.post("/budget/income-plans/2027/days-off", json=bad).status_code == 422
    assert api.post("/budget/income-plans/2027/days-off", json=body | {"kind": "day_off"}).status_code == 422
    assert api.delete(f"/budget/income-plans/2027/days-off/{LEDGER}").status_code == 404


def test_leave_changes_nothing_in_years_without_a_plan(fake_db: FakeSupabase) -> None:
    http = httpx.Client(base_url="https://db.test", transport=httpx.MockTransport(fake_db.handle))
    on_absences_changed(Supabase(http, "token", LEDGER), date(2026, 12, 30), date(2027, 1, 4))
    [request] = fake_db.requests
    assert request.method == "GET"
    assert request.url.params["and"] == "(year.gte.2026,year.lte.2027)"
