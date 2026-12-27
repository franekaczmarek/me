"""Income plans and household contributions against the real database (RLS keeps salaries private)."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from tests.integration.conftest import Supa

YEAR = 2031


@pytest.fixture
def clean(api: TestClient) -> Iterator[None]:
    api.delete(f"/budget/income-plans/{YEAR}")
    api.delete(f"/budget/income-plans/{YEAR + 1}")
    yield
    api.delete(f"/budget/income-plans/{YEAR}")
    api.delete(f"/budget/income-plans/{YEAR + 1}")


@pytest.fixture
def shared(api: TestClient, api2: TestClient, tag: str) -> Iterator[str]:
    for client in (api, api2):
        client.post("/households/me/leave")
    api.post("/households", json={"name": "Income test"})
    code = api.post("/households/me/invites").json()["code"]
    api2.post("/households/join", json={"code": code})
    ledger = api.post("/budget/ledgers", json={"name": f"{tag} ours"}).json()
    yield ledger["id"]
    api.delete(f"/budget/ledgers/{ledger['id']}")
    api2.post("/households/me/leave")
    api.post("/households/me/leave")


def test_income_plan_forecast_items_absences_and_copy(api: TestClient, clean: None) -> None:
    empty = api.get(f"/budget/income-plans/{YEAR}")
    assert empty.status_code == 200 and not empty.json()["exists"]

    r = api.post(f"/budget/income-plans/{YEAR}/items", json={"kind": "salary", "label": "Job", "amount": "10000"})
    assert r.status_code == 201, r.text
    plan = r.json()
    assert plan["exists"] and plan["params_year"] == 2027
    assert plan["months"][0]["net"] == "7147.39"

    bonus = api.post(f"/budget/income-plans/{YEAR}/items", json={"kind": "bonus", "amount": "5000", "months": [6, 12]}).json()
    assert bonus["months"][5]["gross"] == "15000.00"
    item_id = next(i["id"] for i in bonus["items"] if i["kind"] == "bonus")
    changed = api.put(f"/budget/income-items/{item_id}", json={"kind": "bonus", "amount": "6000", "months": [6]}).json()
    assert changed["months"][11]["gross"] == "10000.00"

    sick = api.put(f"/budget/income-plans/{YEAR}/absences", json={"month": 2, "kind": "sick", "days": 3}).json()
    assert sick["months"][1]["sick_pay"] != "0.00"
    cleared = api.put(f"/budget/income-plans/{YEAR}/absences", json={"month": 2, "kind": "sick", "days": 0}).json()
    assert cleared["absences"] == []

    settings = api.put(f"/budget/income-plans/{YEAR}", json={"ppk": True, "pit2": True}).json()
    assert settings["settings"]["ppk"] and settings["months"][0]["ppk_employee"] == "200.00"
    assert len(settings["items"]) == 2  # settings don't touch the income

    copied = api.post(f"/budget/income-plans/{YEAR + 1}/copy-from/{YEAR}").json()
    assert len(copied["items"]) == 2 and copied["settings"]["ppk"]
    assert api.post(f"/budget/income-plans/{YEAR + 1}/copy-from/{YEAR}").status_code == 409

    assert api.delete(f"/budget/income-items/{item_id}").json()["items"][0]["kind"] == "salary"


def test_partner_sees_my_contribution_but_never_my_salary(
    api: TestClient, api2: TestClient, supa: Supa, supa2: Supa, shared: str, clean: None
) -> None:
    api.post(f"/budget/income-plans/{YEAR}/items", json={"kind": "salary", "amount": "10000"})
    r = api.put(f"/budget/ledgers/{shared}/years/{YEAR}/contribution", json={"percent": 50})
    assert r.status_code == 200, r.text
    plan = r.json()
    assert plan["contributions"][0]["monthly"] == "3573.70"  # half of 7147.39
    assert plan["spendable"] == "3573.69"

    # A raise updates the stored amount.
    item = plan["items"][0]["id"]
    raised = api.put(f"/budget/income-items/{item}", json={"kind": "salary", "amount": "12000"}).json()
    assert raised["contributions"][0]["monthly"] != "3573.70"

    # The partner reads the contribution but not the plan behind it, and can't change it.
    seen = supa2.rest("GET", "budget_contributions", params={"ledger_id": f"eq.{shared}", "select": "user_id,percent,monthly"}).json()
    assert [(c["user_id"], c["percent"]) for c in seen] == [(supa.user_id, 50)]
    assert supa2.rest("GET", "budget_income_plans", params={"user_id": f"eq.{supa.user_id}"}).json() == []
    assert supa2.rest("GET", "budget_income_items", params={"user_id": f"eq.{supa.user_id}"}).json() == []
    patched = supa2.rest("PATCH", "budget_contributions", params={"user_id": f"eq.{supa.user_id}"}, json={"percent": 1}).json()
    assert patched == []
    forged = supa2.rest("POST", "budget_contributions", json={"ledger_id": shared, "user_id": supa.user_id, "year": YEAR, "percent": 1})
    assert forged.status_code in (401, 403)

    # Contributions only go to shared budgets.
    mine = next(b for b in api.get("/budget/ledgers").json() if not b["shared"])
    assert api.put(f"/budget/ledgers/{mine['id']}/years/{YEAR}/contribution", json={"percent": 10}).status_code == 422
    sneaky = supa.rest("POST", "budget_contributions", json={"ledger_id": mine["id"], "year": YEAR, "percent": 1})
    assert sneaky.status_code in (401, 403)

    stopped = api.put(f"/budget/ledgers/{shared}/years/{YEAR}/contribution", json={"percent": None}).json()
    assert stopped["contributions"] == []


def test_leave_in_the_calendar_changes_the_forecast_and_my_contribution(
    api: TestClient, supa: Supa, shared: str, clean: None
) -> None:
    api.post(f"/budget/income-plans/{YEAR}/items", json={"kind": "salary", "amount": "10000"})
    before = api.put(f"/budget/ledgers/{shared}/years/{YEAR}/contribution", json={"percent": 50}).json()

    def stored() -> float:
        params = {"ledger_id": f"eq.{shared}", "select": "monthly"}
        return supa.rest("GET", "budget_contributions", params=params).json()[0]["monthly"]

    # Entered in the calendar: seen in To-do and Budget.
    first, last = f"{YEAR}-03-03", f"{YEAR}-03-07"
    sick = api.post("/calendar/days-off", json={"start_date": first, "end_date": last, "kind": "sick"})
    assert sick.status_code == 201, sick.text
    plan = api.get(f"/budget/income-plans/{YEAR}").json()
    assert plan["months"][2]["sick_pay"] != "0.00"
    assert [d["start_date"] for d in plan["days_off"]] == [first]
    assert stored() < float(before["contributions"][0]["monthly"])
    today = api.get("/todo/days", params={"today": first}).json()["days"][0]
    assert today["day_off"]["kind"] == "sick" and today["capacity_min"] == 0

    # Back at work in the middle: the rest of the leave stays.
    assert api.put(f"/calendar/days/{YEAR}-03-05/off", json={"kind": None}).status_code == 204
    spans = [(d["start_date"][-2:], d["end_date"][-2:]) for d in api.get("/calendar/days-off").json()]
    assert spans == [("03", "04"), ("06", "07")]

    # Removed from Budget: gone from the calendar, and the pay is back.
    for d in api.get(f"/budget/income-plans/{YEAR}").json()["days_off"]:
        plan = api.delete(f"/budget/income-plans/{YEAR}/days-off/{d['id']}").json()
    assert plan["average"] == before["average"]
    assert api.get("/calendar/days-off").json() == []
    assert stored() == float(before["contributions"][0]["monthly"])
