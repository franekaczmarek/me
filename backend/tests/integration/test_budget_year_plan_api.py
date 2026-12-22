"""The year plan against the real database: plans, year to date, contributions as income, both budgets."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from tests.integration.conftest import Supa

YEAR = 2031


@pytest.fixture
def shared(api: TestClient, api2: TestClient, tag: str) -> Iterator[dict]:
    for client in (api, api2):
        client.post("/households/me/leave")
        client.delete(f"/budget/income-plans/{YEAR}")
    api.post("/households", json={"name": "Year test"})
    code = api.post("/households/me/invites").json()["code"]
    api2.post("/households/join", json={"code": code})
    ledger = api.post("/budget/ledgers", json={"name": f"{tag} ours"}).json()
    account = api.get(f"/budget/ledgers/{ledger['id']}/accounts").json()[0]
    holidays = api.post(f"/budget/ledgers/{ledger['id']}/categories", json={"name": f"{tag} Holidays", "kind": "expense"}).json()
    yield {"ledger": ledger["id"], "account": account["id"], "holidays": holidays["id"]}
    api.delete(f"/budget/ledgers/{ledger['id']}")
    for client in (api, api2):
        client.delete(f"/budget/income-plans/{YEAR}")
    api2.post("/households/me/leave")
    api.post("/households/me/leave")


def test_year_plan_tracks_the_year_so_far(api: TestClient, api2: TestClient, supa: Supa, supa2: Supa, shared: dict) -> None:
    lid, holidays = shared["ledger"], shared["holidays"]
    r = api.put(f"/budget/ledgers/{lid}/years/{YEAR}/plan/{holidays}", json={"monthly": "2000"})
    assert r.status_code == 200, r.text
    spent = api.post(f"/budget/ledgers/{lid}/transactions",
                     json={"account_id": shared["account"], "date": f"{YEAR}-02-10", "amount": "-12000", "category_id": holidays})
    assert spent.status_code == 201, spent.text

    # Both partners contribute; the household sees amounts, not salaries.
    for client in (api, api2):
        client.post(f"/budget/income-plans/{YEAR}/items", json={"kind": "salary", "amount": "10000"})
    api.put(f"/budget/ledgers/{lid}/years/{YEAR}/contribution", json={"percent": 50})
    api2.put(f"/budget/ledgers/{lid}/years/{YEAR}/contribution", json={"percent": 40})

    plan = api2.get(f"/budget/ledgers/{lid}/years/{YEAR}", params={"today": f"{YEAR}-02-20"}).json()
    line = next(x for x in plan["lines"] if x["category_id"] == holidays)
    assert (line["ytd_planned"], line["ytd_actual"], line["ytd_diff"], line["month_actual"]) == ("4000.00", "12000.00", "-8000.00", "12000.00")
    assert plan["income"]["source"] == "contributions"
    people = {p["user_id"]: p for p in plan["income"]["people"]}
    assert people[supa.user_id]["monthly"] == "3573.70" and not people[supa.user_id]["is_me"]
    assert plan["totals"]["income"] == "6432.66"  # 3573.70 + 2858.96
    assert "average" not in str(plan["income"]["people"])

    # Copy into the next year; removing a plan.
    copied = api.post(f"/budget/ledgers/{lid}/years/{YEAR + 1}/copy-from/{YEAR}").json()
    assert next(x for x in copied["lines"] if x["category_id"] == holidays)["monthly"] == "2000.00"
    assert api.post(f"/budget/ledgers/{lid}/years/{YEAR + 5}/copy-from/{YEAR + 4}").status_code == 404
    cleared = api.put(f"/budget/ledgers/{lid}/years/{YEAR}/plan/{holidays}", json={"monthly": None}).json()
    assert next(x for x in cleared["lines"] if x["category_id"] == holidays)["monthly"] is None
    api.put(f"/budget/ledgers/{lid}/years/{YEAR + 1}/plan/{holidays}", json={"monthly": None})

    # My private budget: income from my plan, my contribution as planned spending.
    mine = next(b for b in api.get("/budget/ledgers").json() if not b["shared"])
    private = api.get(f"/budget/ledgers/{mine['id']}/years/{YEAR}", params={"today": f"{YEAR}-02-20"}).json()
    assert private["income"]["source"] == "income_plan"
    assert private["totals"]["income"] == "7147.39" and private["totals"]["household"] == "3573.70"

    both = api.get(f"/budget/years/{YEAR}/both", params={"today": f"{YEAR}-02-20"}).json()
    assert [b["shared"] for b in both][-1] is True and any(not b["shared"] for b in both)
    assert next(b for b in both if b["ledger_id"] == lid)["other_balance"] == "-12000.00"


def test_suggestions_from_bills(api: TestClient, shared: dict) -> None:
    lid = shared["ledger"]
    r = api.get(f"/budget/ledgers/{lid}/years/{YEAR}/suggest")
    assert r.status_code == 200 and r.json() == []
