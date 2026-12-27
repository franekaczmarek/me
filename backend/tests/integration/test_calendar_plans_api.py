"""Week plans against the real Supabase project: saving, single-day changes, absences, task time, privacy."""

import httpx
import pytest
from fastapi.testclient import TestClient

from tests.integration.conftest import Supa

MON, NEXT_MON = "2027-01-04", "2027-01-11"
FORM = {
    "sleep_start": "23:00", "sleep_end": "07:00",
    "work": [{"days": [1, 2, 3], "start": "09:00", "end": "17:00", "prep_min": 30, "commute_min": 30}],
    "items": [
        {"title": "Lunch", "kind": "meal", "minutes": 30, "start": "13:00"},
        {"title": "Tidy up", "kind": "chores", "minutes": 60, "days": [1]},
    ],
}
BODY = {"name": "January", "starts_on": MON, "ends_on": "2027-01-31", "form": FORM}


def save(api: TestClient, **changes) -> dict:
    response = api.post("/calendar/plans", json=BODY | changes)
    assert response.status_code == 201, response.text
    return response.json()


def day(api: TestClient, when: str) -> dict | None:
    response = api.get("/calendar/plan-days", params={"start": when, "end": when})
    assert response.status_code == 200, response.text
    return next(iter(response.json()), None)


def blocks(api: TestClient, when: str) -> dict[str, dict]:
    found = day(api, when)
    return {b["title"]: b for b in found["blocks"]} if found else {}


@pytest.mark.parametrize("table", ["calendar_plans", "calendar_plan_blocks", "calendar_plan_overrides"])
def test_anonymous_users_cannot_read(anon: httpx.Client, table: str) -> None:
    assert anon.get(f"/rest/v1/{table}").status_code in (401, 403)


def test_a_plan_on_real_days(api: TestClient) -> None:
    plan = save(api)
    assert api.get("/calendar/plans").json() == [plan]
    monday = day(api, MON)
    assert sum(monday["minutes"].values()) + monday["break_min"] + monday["free_min"] == 1440
    assert day(api, "2027-01-03") is None and day(api, "2027-02-01") is None

    # One Monday differs, the others don't.
    tidy = blocks(api, MON)["Tidy up"]
    url = f"/calendar/plan-blocks/{tidy['block_id']}"
    later = {"start_min": 1200, "end_min": 1290}
    for _ in range(2):  # changing the same day again replaces the change
        assert api.put(f"{url}/days/{MON}", json={"time": later}).status_code == 204
    assert (blocks(api, MON)["Tidy up"]["start_min"], blocks(api, NEXT_MON)["Tidy up"]["start_min"]) == (1200, tidy["start_min"])
    assert api.put(f"{url}/days/{NEXT_MON}", json={"time": None}).status_code == 204
    assert "Tidy up" not in blocks(api, NEXT_MON)
    assert day(api, NEXT_MON)["skipped"] == [{"block_id": tidy["block_id"], "title": "Tidy up"}]
    assert api.delete(f"{url}/days/{NEXT_MON}").status_code == 204
    assert api.put(url, json={"start_min": 1080, "end_min": 1140}).status_code == 204
    assert (blocks(api, NEXT_MON)["Tidy up"]["start_min"], blocks(api, MON)["Tidy up"]["start_min"]) == (1080, 1200)

    # Laying the week out again keeps the block, and so the changed day.
    longer = FORM | {"items": [FORM["items"][0], FORM["items"][1] | {"minutes": 90}]}
    assert api.put(f"/calendar/plans/{plan['id']}", json=BODY | {"form": longer}).status_code == 200
    again = blocks(api, NEXT_MON)["Tidy up"]
    assert (again["block_id"], again["end_min"] - again["start_min"]) == (tidy["block_id"], 90)
    assert blocks(api, MON)["Tidy up"]["start_min"] == 1200

    assert api.delete(f"/calendar/plans/{plan['id']}").status_code == 204
    assert day(api, MON) is None


def test_absences_and_task_time_follow_the_plan(api: TestClient) -> None:
    save(api)

    def todo() -> dict:
        return api.get("/todo/days", params={"today": MON}).json()["days"][0]

    assert (todo()["capacity_min"], todo()["is_work_day"]) == (60, True)
    api.put(f"/calendar/days/{MON}/off", json={"kind": "sick"})
    assert not {"Work", "Commute", "Getting ready"} & blocks(api, MON).keys()
    assert (todo()["capacity_min"], todo()["is_work_day"]) == (0, False)
    api.put(f"/calendar/days/{MON}/off", json={"kind": None})
    assert "Work" in blocks(api, MON) and todo()["capacity_min"] == 60


def test_a_new_plan_ends_the_running_one(api: TestClient, supa: Supa) -> None:
    save(api, name="Always", starts_on="2026-12-01", ends_on=None)
    assert api.post("/calendar/plans", json=BODY).status_code == 409
    save(api, shorten_previous=True)
    assert [(p["name"], p["ends_on"]) for p in api.get("/calendar/plans").json()] == [("Always", "2027-01-03"), ("January", "2027-01-31")]
    # The database refuses two plans at once, whatever the app does.
    clash = supa.rest("POST", "calendar_plans", json={"name": "x", "starts_on": MON, "form": {}})
    assert clash.json()["code"] == "23P01"


def test_plans_are_private(api: TestClient, supa: Supa, supa2: Supa, api2: TestClient) -> None:
    plan = save(api)
    block = blocks(api, MON)["Tidy up"]["block_id"]
    assert plan["id"] not in {p["id"] for p in api2.get("/calendar/plans").json()}
    assert api2.put(f"/calendar/plan-blocks/{block}", json={"start_min": 0, "end_min": 60}).status_code == 404
    assert api2.put(f"/calendar/plan-blocks/{block}/days/{MON}", json={"time": None}).status_code == 404
    assert api2.put(f"/calendar/plans/{plan['id']}", json=BODY | {"starts_on": "2031-01-01", "ends_on": "2031-01-02"}).status_code == 404
    foreign = {"plan_id": plan["id"], "weekday": 1, "key": "x", "kind": "other", "title": "x", "start_min": 0, "end_min": 5}
    assert supa2.rest("POST", "calendar_plan_blocks", json=foreign).status_code >= 400
    assert "Tidy up" in blocks(api, MON)


def test_tasks_get_hours_in_the_chores_blocks(api: TestClient) -> None:
    save(api)
    task = api.post("/todo/tasks", json={"title": "Fix the tap", "duration_min": 30}).json()
    fixed = api.post("/todo/tasks", json={"title": "Call", "planned_date": "2027-01-05", "fixed_day": True}).json()
    chores = blocks(api, MON)["Tidy up"]

    found = api.post("/calendar/task-slots", json={"today": MON, "now": "08:00"}).json()
    [change] = [c for c in found["changes"] if c["task_id"] == task["id"]]
    assert change["to_date"] == MON
    assert int(change["to_time"][:2]) * 60 + int(change["to_time"][3:5]) == chores["start_min"]
    assert [u["title"] for u in found["unplaced"]] == ["Call"]  # Tuesdays have no chores

    accepted = [
        {k: change[k] for k in ("task_id", "to_date", "to_time")},
        {"task_id": fixed["id"], "to_date": "2027-01-06"},  # tied to its day: refused
    ]
    assert api.post("/calendar/task-slots/apply", json={"today": MON, "changes": accepted}).json() == {"applied": 1}

    def timed() -> dict:
        return next(t for t in api.get("/todo/tasks", params={"start": MON, "end": "2027-01-31"}).json() if t["id"] == task["id"])

    assert timed()["planned_time"] == change["to_time"]
    api.put(f"/calendar/days/{MON}/off", json={"kind": "sick"})
    sick = api.post("/calendar/sick-days/proposal", json={"today": MON, "now": "08:00", "start": MON, "end": MON}).json()
    assert [b["title"] for b in sick["blocks"]] == ["Tidy up"]
    assert [(c["title"], c["to_date"]) for c in sick["changes"]] == [("Fix the tap", NEXT_MON)]
    # Moved by hand to another day: the hour is gone.
    api.patch(f"/todo/tasks/{task['id']}", json={"planned_date": "2027-01-06"})
    assert timed()["planned_time"] is None
