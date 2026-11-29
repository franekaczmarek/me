"""Shared tasks and events against the real Supabase project, with two test accounts."""

from collections.abc import Iterator
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from tests.integration.conftest import Supa

TODAY = date.today().isoformat()


def wipe(supa: Supa) -> None:
    """Remove everything the account can see (its own and shared rows), then leave its household."""
    for table in ("todo_tasks", "calendar_events"):
        supa.rest("DELETE", table, params={"id": "not.is.null"})
    supa.rest("POST", "rpc/leave_household", json={})


@pytest.fixture(autouse=True)
def household(api: TestClient, api2: TestClient, supa: Supa, supa2: Supa) -> Iterator[str]:
    wipe(supa)
    wipe(supa2)
    home = api.post("/households", json={"name": "Shared test"}).json()
    code = api.post("/households/me/invites").json()["code"]
    assert api2.post("/households/join", json={"code": code}).status_code == 200
    yield home["id"]
    wipe(supa)
    wipe(supa2)


def titles(api: TestClient) -> set[str]:
    feed = api.get("/todo/days", params={"today": TODAY, "sync": "false"}).json()
    return {t["title"] for d in feed["days"] for t in d["tasks"]} | {t["title"] for t in feed["inbox"]}


def test_shared_tasks_show_for_both_and_private_ones_stay_private(
    api: TestClient, api2: TestClient, household: str, tag: str
) -> None:
    api.post("/todo/tasks", json={"title": f"{tag} mine", "planned_date": TODAY})
    shared = api.post("/todo/tasks", json={"title": f"{tag} shared", "planned_date": TODAY, "household_id": household}).json()
    assert shared["household_id"] == household
    assert titles(api) >= {f"{tag} mine", f"{tag} shared"}
    partner_sees = titles(api2)
    assert f"{tag} shared" in partner_sees
    assert f"{tag} mine" not in partner_sees


def test_the_partner_changes_and_ticks_off_a_shared_task(
    api: TestClient, api2: TestClient, supa2: Supa, household: str, tag: str
) -> None:
    shared = api.post("/todo/tasks", json={"title": f"{tag} trash", "planned_date": TODAY, "household_id": household}).json()
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    moved = api2.patch(f"/todo/tasks/{shared['id']}", json={"planned_date": tomorrow, "assignee_id": supa2.user_id})
    assert (moved.status_code, moved.json()["assignee_id"]) == (200, supa2.user_id)
    done = api2.post(f"/todo/tasks/{shared['id']}/complete", json={}).json()
    assert (done["status"], done["completed_by"]) == ("done", supa2.user_id)
    reopened = api.post(f"/todo/tasks/{shared['id']}/reopen").json()
    assert reopened["completed_by"] is None


def test_assigned_tasks_count_for_their_assignee_only(
    api: TestClient, api2: TestClient, supa: Supa, supa2: Supa, household: str, tag: str
) -> None:
    body = {"planned_date": TODAY, "duration_min": 40, "household_id": household}
    api.post("/todo/tasks", json={**body, "title": f"{tag} for partner", "assignee_id": supa2.user_id})
    api.post("/todo/tasks", json={**body, "title": f"{tag} anyone"})

    def today_minutes(client: TestClient) -> int:
        feed = client.get("/todo/days", params={"today": TODAY, "sync": "false"}).json()
        return next(d for d in feed["days"] if d["date"] == TODAY)["planned_min"]

    assert today_minutes(api) == 0
    assert today_minutes(api2) == 40


def test_assignees_and_households_are_checked(
    api: TestClient, api2: TestClient, supa: Supa, household: str, tag: str
) -> None:
    outsider = "00000000-0000-0000-0000-000000000001"
    bad_assignee = api.post("/todo/tasks", json={"title": f"{tag} x", "household_id": household, "assignee_id": outsider})
    assert bad_assignee.status_code == 422
    other_household = "00000000-0000-0000-0000-000000000002"
    assert api.post("/todo/tasks", json={"title": f"{tag} y", "household_id": other_household}).status_code in (403, 422)


def test_leaving_hides_the_households_tasks(
    api: TestClient, api2: TestClient, supa2: Supa, household: str, tag: str
) -> None:
    api.post("/todo/tasks", json={"title": f"{tag} shared", "planned_date": TODAY, "household_id": household})
    mine = api2.post("/todo/tasks", json={"title": f"{tag} partner shared", "planned_date": TODAY, "household_id": household}).json()
    assert api2.post("/households/me/leave").status_code == 204
    assert f"{tag} shared" not in titles(api2)
    # What the partner shared stays with the household.
    assert f"{tag} partner shared" not in titles(api2)
    assert f"{tag} partner shared" in titles(api)
    assert api2.patch(f"/todo/tasks/{mine['id']}", json={"title": "back"}).status_code == 404


def test_shared_events_show_in_both_calendars(
    api: TestClient, api2: TestClient, supa: Supa, household: str, tag: str
) -> None:
    event = {"title": f"{tag} dinner", "start_date": TODAY, "end_date": TODAY, "start_time": "19:00", "end_time": "21:00"}
    api.post("/calendar/events", json={**event, "title": f"{tag} private"})
    shared = api.post("/calendar/events", json={**event, "household_id": household}).json()
    assert shared["user_id"] == supa.user_id
    seen = {e["title"] for e in api2.get("/calendar/events", params={"start": TODAY, "end": TODAY}).json()}
    assert f"{tag} dinner" in seen
    assert f"{tag} private" not in seen
    # The partner can change it; the creator's timeline entry is not touched.
    changed = api2.put(f"/calendar/events/{shared['id']}", json={**event, "title": f"{tag} dinner at 8", "household_id": household})
    assert changed.status_code == 200


def test_the_leaderboard_counts_shared_tasks_by_who_did_them(
    api: TestClient, api2: TestClient, supa: Supa, supa2: Supa, household: str, tag: str
) -> None:
    shared = api.post("/todo/tasks", json={"title": f"{tag} dishes", "planned_date": TODAY, "household_id": household}).json()
    private = api.post("/todo/tasks", json={"title": f"{tag} mine", "planned_date": TODAY}).json()
    api2.post(f"/todo/tasks/{shared['id']}/complete", json={})
    api.post(f"/todo/tasks/{private['id']}/complete", json={})
    for client, me in ((api, supa.user_id), (api2, supa2.user_id)):
        board = client.get("/todo/leaderboard", params={"today": TODAY, "period": "week"}).json()
        counts = {p["user_id"]: p["done"] for p in board["people"]}
        assert counts == {supa.user_id: 0, supa2.user_id: 1}
        assert [p["user_id"] for p in board["people"] if p["is_me"]] == [me]
