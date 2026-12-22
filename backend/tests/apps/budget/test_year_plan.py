from datetime import date
from decimal import Decimal as D

import pytest
from fastapi.testclient import TestClient

from app.apps.budget.income_plan import build_plan
from app.apps.budget.schemas import Ledger
from app.apps.budget.year_plan import Person, build_year, months_elapsed, people_of_budget, suggestions
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

LID = "44444444-4444-4444-4444-444444444444"
ME = "11111111-1111-1111-1111-111111111111"
HER = "22222222-2222-2222-2222-222222222222"
HOLIDAYS, FOOD, EATING_OUT, SALARY = (f"{n}{n}{n}{n}{n}{n}{n}{n}-0000-0000-0000-000000000000" for n in "abcd")
PRIVATE = Ledger(id=LID, name="Mine", currency="PLN", household_id=None, owner_id=ME)
SHARED = Ledger(id=LID, name="Ours", currency="PLN", household_id=HER, owner_id=ME)


def cat(cid: str, name: str, kind: str = "expense", parent: str | None = None, archived: bool = False, position: int = 0) -> dict:
    return {"id": cid, "parent_id": parent, "name": name, "kind": kind, "color": "#4cc9a0", "archived": archived, "position": position}


CATS = [cat(HOLIDAYS, "Holidays"), cat(FOOD, "Food", position=1), cat(EATING_OUT, "Eating out", parent=FOOD), cat(SALARY, "Salary", "income")]


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token()}"
    return client


def test_months_elapsed() -> None:
    assert months_elapsed(2027, date(2026, 12, 22)) == 0
    assert months_elapsed(2027, date(2027, 2, 1)) == 2
    assert months_elapsed(2027, date(2028, 1, 1)) == 12


def test_holidays_over_plan_in_february() -> None:
    plans = [{"category_id": HOLIDAYS, "monthly": 2000}]
    ytd = [{"category_id": HOLIDAYS, "income": 0, "spending": 12000}]
    out = build_year(2027, date(2027, 2, 15), SHARED, CATS, plans, ytd, ytd, [])
    holidays = next(line for line in out.lines if line.name == "Holidays")
    assert (holidays.ytd_planned, holidays.ytd_actual, holidays.ytd_diff) == (D("4000"), D("12000.00"), D("-8000.00"))
    assert out.months_elapsed == 2


def test_subcategories_add_up_to_their_top_level() -> None:
    plans = [{"category_id": FOOD, "monthly": 1000}, {"category_id": EATING_OUT, "monthly": 400}]
    ytd = [{"category_id": FOOD, "income": 0, "spending": 900}, {"category_id": EATING_OUT, "income": 50, "spending": 550}]
    out = build_year(2027, date(2027, 1, 31), PRIVATE, CATS, plans, ytd, [], [{"amount": -120, "category_id": EATING_OUT}])
    food = next(line for line in out.lines if line.name == "Food")
    eating = next(line for line in out.lines if line.name == "Eating out")
    assert (food.monthly, food.planned, food.ytd_actual, food.upcoming) == (D("1000.00"), D("1400.00"), D("1400.00"), D("120.00"))
    assert (eating.planned, eating.ytd_actual, eating.ytd_diff) == (D("400.00"), D("500.00"), D("-100.00"))
    assert [line.name for line in out.lines] == ["Holidays", "Food", "Eating out", "Salary"]
    assert out.totals.spending == D("1400.00")
    assert out.income.source == "categories" and out.totals.income == 0


def test_archived_categories_show_only_when_used() -> None:
    cats = [*CATS, cat("eeeeeeee-0000-0000-0000-000000000000", "Old", archived=True)]
    out = build_year(2027, date(2027, 1, 1), PRIVATE, cats, [], [], [], [])
    assert "Old" not in [line.name for line in out.lines]


def test_private_budget_income_comes_from_my_income_plan() -> None:
    salary = {"id": ME, "kind": "salary", "label": "", "amount": 20000, "from_month": 1, "to_month": 12, "months": [],
              "creative_pct": 0, "employer": "", "position": 0}
    my = build_plan(2027, date(2027, 3, 10), {"items": [salary], "absences": []}, [],
                    [{"ledger_id": LID, "percent": 50, "monthly": 6000, "ledger": {"name": "Ours"}}], None)
    plans = [{"category_id": FOOD, "monthly": 1000}]
    ytd = [{"category_id": SALARY, "income": "41891.34", "spending": 0}, {"category_id": FOOD, "income": 0, "spending": 2500}]
    out = build_year(2027, date(2027, 3, 10), PRIVATE, CATS, plans, ytd, [], [], my_plan=my)
    t = out.totals
    assert out.income.source == "income_plan" and t.income == my.average
    assert t.household == D("6000.00")
    assert t.savings == my.average - D("6000") - D("1000")
    assert out.income.frozen == my.months[2].buffer > 0
    assert t.ytd_savings_actual == t.ytd_income_actual - D("2500.00") - D("18000.00") - out.income.frozen


def test_shared_budget_income_is_the_members_contributions() -> None:
    people = [Person(user_id=ME, name="Me", color="#000", is_me=True, percent=D("50"), monthly=D("4000")),
              Person(user_id=HER, name="Her", color="#000", is_me=False, percent=D("40"), monthly=D("3500"))]
    out = build_year(2027, date(2027, 1, 5), SHARED, CATS, [{"category_id": HOLIDAYS, "monthly": 2000}], [], [], [], people=people)
    assert (out.income.source, out.totals.income, out.totals.savings) == ("contributions", D("7500"), D("5500.00"))


def test_people_of_budget_skips_former_members() -> None:
    members = [{"user_id": ME, "display_name": "Franek", "color": "#ff7a6b"}, {"user_id": HER, "display_name": None, "email": "ola@x.pl", "color": None}]
    contributions = [{"user_id": ME, "percent": 50, "monthly": 4000}, {"user_id": HER, "percent": 40, "monthly": 3000},
                     {"user_id": "33333333-3333-3333-3333-333333333333", "percent": 10, "monthly": 1}]
    people = people_of_budget(members, contributions, ME)
    assert [(p.name, p.is_me, p.monthly) for p in people] == [("Franek", True, D("4000.00")), ("ola", False, D("3000.00"))]


def test_suggestions_average_the_years_bills() -> None:
    occ = [{"amount": -1200, "recurring": {"category_id": FOOD, "name": "Box diet"}}] * 12 + [
        {"amount": -600, "recurring": {"category_id": HOLIDAYS, "name": "Insurance"}},
        {"amount": 5000, "recurring": {"category_id": SALARY, "name": "Pay"}},
        {"amount": -10, "recurring": {"category_id": None, "name": "Loose"}},
    ]
    out = suggestions(CATS, occ)
    assert [(s.name, s.monthly, s.sources) for s in out] == [("Food", D("1200.00"), ["Box diet"]), ("Holidays", D("50.00"), ["Insurance"])]


def test_negative_plans_are_refused(api: TestClient, fake_db: FakeSupabase) -> None:
    response = api.put(f"/budget/ledgers/{LID}/years/2027/plan/{FOOD}", json={"monthly": "-5"})
    assert response.status_code == 422
    assert fake_db.requests == []
