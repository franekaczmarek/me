"""The self-adjusting plan against the real database: moving, undoing, ticking off, two tabs at once, privacy."""

from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
from fastapi.testclient import TestClient

from tests.integration.conftest import Supa
from tests.integration.test_calendar_plans_api import MON, NEXT_MON, blocks, day, save

STUDY = {"title": "Study", "kind": "study", "minutes": 60, "days": [1], "start": "18:00"}
ITEMS = [{"title": "Lunch", "kind": "meal", "minutes": 30, "start": "13:00"}, STUDY]
FORM = {
    "sleep_start": "23:00", "sleep_end": "07:00", "items": ITEMS,
    "work": [{"days": [1, 2, 3], "start": "09:00", "end": "17:00", "prep_min": 30, "commute_min": 30}],
}


@pytest.fixture(autouse=True)
def fresh(supa: Supa) -> None:
    """E2E tests leave a ranking and a log behind, which the first test here would see."""
    for table in ("calendar_plan_changes", "calendar_priorities"):
        supa.rest("DELETE", table, params={"user_id": f"eq.{supa.user_id}"}).raise_for_status()


def run(api: TestClient, when: str = MON, now: str = "08:00") -> dict:
    response = api.post("/calendar/replan", json={"today": when, "now": now})
    assert response.status_code == 200, response.text
    return response.json()


def times(block: dict) -> tuple[int, int]:
    return block["start_min"], block["end_min"]


@pytest.mark.parametrize("table", ["calendar_plan_checks", "calendar_priorities", "calendar_plan_changes"])
def test_anonymous_users_cannot_read(anon: httpx.Client, table: str) -> None:
    assert anon.get(f"/rest/v1/{table}").status_code in (401, 403)


def test_missed_moved_undone(api: TestClient) -> None:
    save(api, form=FORM)
    assert run(api)["changed"] is False
    found = run(api, now="19:31")
    assert found["changed"] is True
    [group] = found["groups"]
    assert [(c["title"], c["from_min"], c["to_day"], c["to_min"]) for c in group["changes"]] == [("Study", 1080, MON, 1175)]
    assert times(blocks(api, MON)["Study"]) == (1175, 1235)
    again = run(api, now="19:32")
    assert again["changed"] is False and again["groups"] == [group]

    assert api.post(f"/calendar/replan/{group['id']}/undo").json() == {"restored": 1}
    study = blocks(api, MON)["Study"]
    assert times(study) == (1080, 1140) and study["override_id"] is None
    after = run(api, now="19:33")
    assert (after["changed"], after["groups"]) == (False, [])
    assert api.post(f"/calendar/replan/{group['id']}/undo").status_code == 404


def test_made_up_on_another_day_until_the_first_one_is_ticked(api: TestClient) -> None:
    save(api, form=FORM)
    run(api)
    study = blocks(api, MON)["Study"]
    assert run(api, "2027-01-05")["changed"] is True
    assert "Study" not in blocks(api, MON)
    extra = blocks(api, "2027-01-05")["Study"]
    assert extra["block_id"] is None and extra["source_day"] == MON
    later = {"start_min": 1200, "end_min": 1260}
    assert api.put(f"/calendar/plan-extras/{extra['override_id']}", json=later).status_code == 204
    done = f"/calendar/plan-extras/{extra['override_id']}/done"
    assert [api.put(done).status_code for _ in range(2)] == [204, 204]
    assert blocks(api, "2027-01-05")["Study"]["done"] is True
    # Done and missed again are different things: it stays where it is.
    assert run(api, "2027-01-06")["changed"] is False
    assert api.delete(done).status_code == 204
    # It was Monday's study that was done.
    assert api.put(f"/calendar/plan-blocks/{study['block_id']}/days/{MON}/done").status_code == 204
    assert "Study" not in blocks(api, "2027-01-05")


def test_longer_work_and_back(api: TestClient) -> None:
    save(api, form=FORM)
    run(api)
    work = [b for b in day(api, MON)["blocks"] if b["title"] == "Work"][-1]
    url = f"/calendar/plan-blocks/{work['block_id']}/days/{MON}"
    assert api.put(url, json={"time": {"start_min": work["start_min"], "end_min": 1080}}).status_code == 204
    assert times(blocks(api, MON)["Commute home"]) == (1080, 1110)
    found = run(api, now="16:00")
    assert times(blocks(api, MON)["Study"]) == (1120, 1180)
    assert found["groups"][0]["changes"][0]["reason"].endswith("takes its time")
    assert times(blocks(api, NEXT_MON)["Study"]) == (1080, 1140)
    assert api.delete(url).status_code == 204
    assert times(blocks(api, MON)["Commute home"]) == (1020, 1050)


def test_a_missed_task_moves_and_undo_keeps_what_was_done_since(api: TestClient) -> None:
    save(api, form=FORM)
    run(api)
    task = api.post("/todo/tasks", json={"title": "Call", "planned_date": MON, "planned_time": "17:40", "duration_min": 15}).json()
    groups = run(api, "2027-01-05")["groups"]

    def now() -> dict:
        return next(t for t in api.get("/todo/tasks", params={"start": MON, "end": "2027-01-12"}).json() if t["id"] == task["id"])

    moved = now()
    assert (moved["planned_date"], moved["postponed_count"]) == ("2027-01-05", 1)
    mine = next(g["id"] for g in groups if g["changes"][0]["title"] == "Call")
    assert api.post(f"/calendar/replan/{mine}/undo").json() == {"restored": 1}
    assert (now()["planned_date"], now()["planned_time"], now()["postponed_count"]) == (MON, "17:40:00", 0)


def test_two_tabs_make_one_change(api: TestClient) -> None:
    save(api, form=FORM)
    run(api)
    with ThreadPoolExecutor(4) as pool:
        answers = list(pool.map(lambda _: run(api, "2027-01-05"), range(4)))
    assert sum(a["changed"] for a in answers) == 1
    assert [b["title"] for b in day(api, "2027-01-05")["blocks"]].count("Study") == 1


def test_priorities_and_importance(api: TestClient) -> None:
    save(api, form=FORM)
    ranking = ["reading", "study", "chores", "activity", "leisure"]
    body = {"today": MON, "now": "08:00", "ranking": ranking}
    assert api.put("/calendar/priorities", json={**body, "auto": False}).status_code == 200
    assert api.get("/calendar/priorities").json() == {"ranking": ranking, "auto": False}
    off = run(api, "2027-01-05")
    assert (off["auto"], off["changed"]) == (False, False) and "Study" in blocks(api, MON)
    study = blocks(api, MON)["Study"]
    assert api.put(f"/calendar/plan-blocks/{study['block_id']}/importance", json={"importance": "high"}).status_code == 204
    assert blocks(api, NEXT_MON)["Study"]["importance"] == "high"


def test_nobody_else_can_see_or_undo(api: TestClient, api2: TestClient, supa2: Supa) -> None:
    save(api, form=FORM)
    run(api)
    [group] = run(api, "2027-01-05")["groups"]
    study = blocks(api, NEXT_MON)["Study"]
    assert api2.post(f"/calendar/replan/{group['id']}/undo").status_code == 404
    assert api2.put(f"/calendar/plan-blocks/{study['block_id']}/days/{NEXT_MON}/done").status_code == 404
    assert supa2.rest("POST", "calendar_plan_checks", json={"block_id": study["block_id"], "day": NEXT_MON}).status_code >= 400
    for table in ("calendar_plan_changes", "calendar_plan_checks", "calendar_priorities"):
        rows = supa2.rest("GET", table, params={"select": "user_id"}).json()
        assert all(r["user_id"] == supa2.user_id for r in rows)


def test_deleting_a_plan_dismisses_what_it_moved(api: TestClient) -> None:
    plan = save(api, form=FORM)
    run(api)
    assert run(api, now="19:31")["groups"]
    other = save(api, name="Later", starts_on="2027-03-01", ends_on=None)
    assert api.delete(f"/calendar/plans/{other['id']}").status_code == 204
    assert run(api, now="19:32")["groups"]
    assert api.delete(f"/calendar/plans/{plan['id']}").status_code == 204
    assert run(api, now="19:33")["groups"] == []
