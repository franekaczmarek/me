import json

import pytest
from fastapi.testclient import TestClient

from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

USER_ID = "11111111-1111-1111-1111-111111111111"
TASK_ID = "55555555-5555-5555-5555-555555555555"
ROUTINE_ID = "66666666-6666-6666-6666-666666666666"

TASK_ROW = {
    "id": TASK_ID,
    "title": "Pay rent",
    "notes": "",
    "planned_date": "2026-03-04",
    "deadline": None,
    "duration_min": 15,
    "priority": "normal",
    "fixed_day": False,
    "status": "open",
    "completed_at": None,
    "first_planned_date": "2026-03-04",
    "postponed_count": 0,
    "routine_id": None,
    "occurrence_date": None,
    "position": 0,
    "created_at": "2026-03-01T10:00:00+00:00",
}
ROUTINE_ROW = {
    "id": ROUTINE_ID,
    "title": "Workout",
    "notes": "",
    "kind": "weekly",
    "weekdays": [3],  # Wednesday
    "interval_days": None,
    "month_day": None,
    "duration_min": 45,
    "priority": "normal",
    "starts_on": "2026-01-01",
}


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token(user_id=USER_ID)}"
    return client


def requests_to(fake_db: FakeSupabase, path: str, method: str | None = None):
    return [r for r in fake_db.requests if r.url.path == path and (method is None or r.method == method)]


# --- days feed -----------------------------------------------------------------------


def test_days_feed_requires_a_token(client: TestClient, fake_db: FakeSupabase) -> None:
    assert client.get("/todo/days").status_code == 401
    assert fake_db.requests == []


def occurrence_row(day: str, status: str = "open", **fields) -> dict:
    return {
        **TASK_ROW,
        "id": f"8888888{day[-1]}-8888-8888-8888-888888888888",
        "title": "Workout",
        "planned_date": day,
        "status": status,
        "routine_id": ROUTINE_ID,
        "occurrence_date": day,
        **fields,
    }


def test_days_feed(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [])  # routines
    fake_db.reply(
        200,
        [
            TASK_ROW,
            {**TASK_ROW, "id": "77777777-7777-7777-7777-777777777777", "planned_date": None},
            occurrence_row("2026-03-02"),  # undone 2 days ago: stays on its day
            occurrence_row("2026-02-24"),  # undone more than a week ago → missed
        ],
    )
    fake_db.reply(200, [])  # schedule: defaults
    fake_db.reply(200, [])  # events
    fake_db.reply(200, [])  # days off
    fake_db.reply(204)  # mark missed

    response = api.get("/todo/days", params={"today": "2026-03-04"})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["today"] == "2026-03-04"
    past, today = body["days"][:2]
    assert [d["date"] for d in body["days"]][:3] == ["2026-03-02", "2026-03-04", "2026-03-05"]
    assert past["is_overdue"] and [t["title"] for t in past["tasks"]] == ["Workout"]
    assert today["is_today"] and today["planned_min"] == 15
    assert today["capacity_min"] == 180
    assert [t["title"] for t in today["tasks"]] == ["Pay rent"]
    assert len(body["inbox"]) == 1
    assert "2026-02-24" not in response.text  # the missed occurrence isn't shown

    [tasks_query] = requests_to(fake_db, "/rest/v1/todo_tasks", "GET")
    assert "status" not in tasks_query.url.params
    assert "and(planned_date.is.null,status.neq.missed)" in tasks_query.url.params["or"]
    assert "and(planned_date.gte.2026-02-25,planned_date.lt.2026-03-04,status.eq.done)" in tasks_query.url.params["or"]
    [missed] = requests_to(fake_db, "/rest/v1/todo_tasks", "PATCH")
    assert missed.url.params["planned_date"] == "lt.2026-02-25"
    assert missed.url.params["routine_id"] == "not.is.null"
    assert json.loads(missed.content) == {"status": "missed"}
    assert requests_to(fake_db, "/rest/v1/todo_tasks", "POST") == []


def test_days_feed_creates_routine_occurrences_for_two_weeks(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [ROUTINE_ROW])
    fake_db.reply(200, [])  # tasks
    fake_db.reply(200, [])  # schedule
    fake_db.reply(200, [])  # events
    fake_db.reply(200, [])  # days off
    fake_db.reply(201, [occurrence_row("2026-03-04"), occurrence_row("2026-03-11")])  # inserted
    response = api.get("/todo/days", params={"today": "2026-03-04"})
    assert response.status_code == 200, response.text

    [insert] = requests_to(fake_db, "/rest/v1/todo_tasks", "POST")
    assert insert.url.params["on_conflict"] == "routine_id,occurrence_date"
    assert "ignore-duplicates" in insert.headers["Prefer"]
    assert "return=representation" in insert.headers["Prefer"]
    rows = json.loads(insert.content)
    # Wednesdays from 2026-03-04 to 2026-03-17.
    assert [r["occurrence_date"] for r in rows] == ["2026-03-04", "2026-03-11"]
    assert (rows[0]["planned_date"], rows[0]["routine_id"], rows[0]["duration_min"]) == ("2026-03-04", ROUTINE_ID, 45)
    # Shown right away, without reading the tasks again.
    assert [t["title"] for t in response.json()["days"][0]["tasks"]] == ["Workout"]
    assert len(requests_to(fake_db, "/rest/v1/todo_tasks", "GET")) == 1
    assert requests_to(fake_db, "/rest/v1/todo_tasks", "PATCH") == []


def test_days_feed_writes_nothing_when_routines_are_in_sync(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [ROUTINE_ROW])
    # Today's occurrence moved to the inbox, next week's skipped by the user.
    fake_db.reply(200, [occurrence_row("2026-03-04", planned_date=None), occurrence_row("2026-03-11", "missed")])
    response = api.get("/todo/days", params={"today": "2026-03-04"})

    assert response.status_code == 200, response.text
    assert {r.method for r in fake_db.requests} == {"GET"}
    body = response.json()
    assert [t["title"] for t in body["inbox"]] == ["Workout"]
    assert all(d["tasks"] == [] for d in body["days"])  # the skipped one stays hidden


def test_days_feed_without_sync_only_reads(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [TASK_ROW])
    response = api.get("/todo/days", params={"today": "2026-03-04", "sync": "false"})

    assert response.status_code == 200, response.text
    assert [t["title"] for t in response.json()["days"][0]["tasks"]] == ["Pay rent"]
    assert {r.method for r in fake_db.requests} == {"GET"}
    assert requests_to(fake_db, "/rest/v1/todo_routines") == []
    paths = sorted(r.url.path for r in fake_db.requests)
    assert paths == sorted(
        [
            "/rest/v1/todo_tasks", "/rest/v1/calendar_days_off", "/rest/v1/calendar_work_schedule",
            "/rest/v1/calendar_events", "/rest/v1/calendar_plans",
        ]
    )


def test_days_feed_rejects_a_bad_date(api: TestClient, fake_db: FakeSupabase) -> None:
    assert api.get("/todo/days", params={"today": "tomorrow"}).status_code == 422


# --- tasks ---------------------------------------------------------------------------


def test_create_task_in_the_inbox(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(201, [{**TASK_ROW, "planned_date": None}])
    response = api.post("/todo/tasks", json={"title": " Pay rent ", "duration_min": 15})
    assert response.status_code == 201
    assert fake_db.last_json == {
        "title": "Pay rent",
        "notes": "",
        "planned_date": None,
        "planned_time": None,
        "deadline": None,
        "duration_min": 15,
        "priority": "normal",
        "fixed_day": False,
        "household_id": None,
        "assignee_id": None,
    }


@pytest.mark.parametrize(
    "body",
    [
        {"title": ""},
        {"title": "x", "priority": "urgent"},
        {"title": "x", "duration_min": 0},
        {"title": "x", "fixed_day": True},
        {"title": "x", "planned_date": "soon"},
        {"title": "x", "planned_time": "10:00"},
    ],
)
def test_invalid_tasks_are_rejected(api: TestClient, fake_db: FakeSupabase, body: dict) -> None:
    assert api.post("/todo/tasks", json=body).status_code == 422
    assert fake_db.requests == []


def test_move_task_to_the_inbox_unfixes_it(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{**TASK_ROW, "planned_date": None}])
    assert api.patch(f"/todo/tasks/{TASK_ID}", json={"planned_date": None}).status_code == 200
    assert fake_db.last_json == {"planned_date": None, "planned_time": None, "fixed_day": False}


def test_update_task(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{**TASK_ROW, "planned_date": "2026-03-06"}])
    response = api.patch(f"/todo/tasks/{TASK_ID}", json={"planned_date": "2026-03-06", "priority": "high"})
    assert response.status_code == 200
    # Another day, another hour.
    assert fake_db.last_json == {"planned_date": "2026-03-06", "planned_time": None, "priority": "high"}


def test_a_task_can_have_an_hour(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{**TASK_ROW, "planned_time": "17:30:00"}])
    found = api.patch(f"/todo/tasks/{TASK_ID}", json={"planned_date": "2026-03-06", "planned_time": "17:30"})
    assert (found.status_code, found.json()["planned_time"]) == (200, "17:30:00")
    assert fake_db.last_json == {"planned_date": "2026-03-06", "planned_time": "17:30:00"}
    fake_db.reply(200, [TASK_ROW])
    api.patch(f"/todo/tasks/{TASK_ID}", json={"title": "x"})
    assert fake_db.last_json == {"title": "x"}  # the hour stays


@pytest.mark.parametrize("body", [{}, {"title": None}, {"position": -1}, {"planned_date": None, "planned_time": "10:00"}])
def test_invalid_updates(api: TestClient, fake_db: FakeSupabase, body: dict) -> None:
    assert api.patch(f"/todo/tasks/{TASK_ID}", json=body).status_code == 422


def test_update_missing_task_is_404(api: TestClient, fake_db: FakeSupabase) -> None:
    assert api.patch(f"/todo/tasks/{TASK_ID}", json={"title": "x"}).status_code == 404


def test_complete_a_planned_task(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"planned_date": "2026-03-04"}])
    fake_db.reply(200, [{**TASK_ROW, "status": "done", "completed_at": "2026-03-04T18:00:00+00:00"}])
    response = api.post(f"/todo/tasks/{TASK_ID}/complete", json={"today": "2026-03-04"})
    assert response.status_code == 200
    assert response.json()["status"] == "done"
    assert fake_db.last_json["status"] == "done"
    assert fake_db.last_json["completed_at"]
    assert "planned_date" not in fake_db.last_json


def test_completing_from_the_inbox_records_the_day(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"planned_date": None}])
    fake_db.reply(200, [{**TASK_ROW, "status": "done", "completed_at": "2026-03-04T18:00:00+00:00"}])
    api.post(f"/todo/tasks/{TASK_ID}/complete", json={"today": "2026-03-04"})
    assert fake_db.last_json["planned_date"] == "2026-03-04"


def test_completing_a_past_task_counts_on_its_day(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"planned_date": "2026-03-02"}])
    fake_db.reply(200, [{**TASK_ROW, "status": "done", "completed_at": "2026-03-02T12:00:00+00:00"}])
    api.post(f"/todo/tasks/{TASK_ID}/complete", json={"today": "2026-03-04"})
    assert fake_db.last_json["completed_at"] == "2026-03-02T12:00:00+00:00"
    assert "planned_date" not in fake_db.last_json


def test_complete_missing_task_is_404(api: TestClient, fake_db: FakeSupabase) -> None:
    assert api.post(f"/todo/tasks/{TASK_ID}/complete").status_code == 404


def test_reopen(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [TASK_ROW])
    assert api.post(f"/todo/tasks/{TASK_ID}/reopen").status_code == 200
    assert fake_db.last_json == {"status": "open", "completed_at": None}


def test_skip_marks_an_open_task_missed(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{**TASK_ROW, "status": "missed"}])
    response = api.post(f"/todo/tasks/{TASK_ID}/skip")
    assert response.status_code == 200
    assert response.json()["status"] == "missed"
    assert fake_db.last_json == {"status": "missed", "completed_at": None}
    [patch] = requests_to(fake_db, "/rest/v1/todo_tasks", "PATCH")
    assert patch.url.params["status"] == "eq.open"


def test_skip_a_missing_or_done_task_is_404(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [])
    assert api.post(f"/todo/tasks/{TASK_ID}/skip").status_code == 404


def test_delete_a_task(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [])  # not a routine occurrence
    fake_db.reply(200, [{"id": TASK_ID}])
    assert api.delete(f"/todo/tasks/{TASK_ID}").status_code == 204
    assert fake_db.last.method == "DELETE"


def test_deleting_a_routine_occurrence_skips_it(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"id": TASK_ID}])
    assert api.delete(f"/todo/tasks/{TASK_ID}").status_code == 204
    assert fake_db.last.method == "PATCH"
    assert fake_db.last_json == {"status": "missed", "completed_at": None}


def test_delete_missing_task_is_404(api: TestClient, fake_db: FakeSupabase) -> None:
    assert api.delete(f"/todo/tasks/{TASK_ID}").status_code == 404


def test_tasks_in_a_range(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [])
    response = api.get("/todo/tasks", params={"start": "2026-10-01", "end": "2026-10-31"})
    assert response.status_code == 200
    params = fake_db.last.url.params
    assert params["and"] == "(planned_date.gte.2026-10-01,planned_date.lte.2026-10-31)"
    assert params["status"] == "neq.missed"
    assert "source_event_id" in params["select"]


@pytest.mark.parametrize("params", [{"start": "2026-10-31", "end": "2026-10-01"}, {"start": "2026-01-01", "end": "2027-06-01"}])
def test_tasks_in_a_range_rejects_bad_ranges(api: TestClient, fake_db: FakeSupabase, params: dict) -> None:
    assert api.get("/todo/tasks", params=params).status_code == 422


HOME = "33333333-3333-3333-3333-333333333333"
PARTNER = "22222222-2222-2222-2222-222222222222"


def test_create_a_shared_task_for_someone(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(201, [{**TASK_ROW, "household_id": HOME, "assignee_id": PARTNER, "user_id": USER_ID}])
    body = {"title": "Buy milk", "household_id": HOME, "assignee_id": PARTNER}
    response = api.post("/todo/tasks", json=body)
    assert response.status_code == 201
    assert (fake_db.last_json["household_id"], fake_db.last_json["assignee_id"]) == (HOME, PARTNER)
    assert response.json()["assignee_id"] == PARTNER


def test_only_shared_tasks_can_be_assigned(api: TestClient, fake_db: FakeSupabase) -> None:
    assert api.post("/todo/tasks", json={"title": "x", "assignee_id": PARTNER}).status_code == 422
    assert api.patch(f"/todo/tasks/{TASK_ID}", json={"household_id": None, "assignee_id": PARTNER}).status_code == 422
    assert fake_db.requests == []


def test_make_a_task_private_or_unassign_it(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [TASK_ROW])
    assert api.patch(f"/todo/tasks/{TASK_ID}", json={"household_id": None}).status_code == 200
    assert fake_db.last_json == {"household_id": None}
    fake_db.reply(200, [TASK_ROW])
    assert api.patch(f"/todo/tasks/{TASK_ID}", json={"assignee_id": None}).status_code == 200
    assert fake_db.last_json == {"assignee_id": None}


def test_a_change_the_household_forbids_is_403(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(403, {"code": "42501", "message": "new row violates row-level security policy"})
    assert api.patch(f"/todo/tasks/{TASK_ID}", json={"household_id": HOME}).status_code == 403


def test_completing_and_reopening_a_linked_task_tells_other_apps(api: TestClient, fake_db: FakeSupabase) -> None:
    from app.ecosystem import events

    seen: list[tuple[str, str]] = []
    events.subscribe("task.completed", lambda db, task: seen.append(("completed", task["source_ref"])))
    events.subscribe("task.reopened", lambda db, task: seen.append(("reopened", task["source_ref"])))
    linked = {**TASK_ROW, "source_app": "budget", "source_ref": "occ-1"}
    fake_db.reply(200, [{"planned_date": "2026-03-04"}])
    fake_db.reply(200, [{**linked, "status": "done", "completed_at": "2026-03-04T12:00:00+00:00"}])
    api.post(f"/todo/tasks/{TASK_ID}/complete", json={"today": "2026-03-04"})
    fake_db.reply(200, [linked])
    api.post(f"/todo/tasks/{TASK_ID}/reopen")
    fake_db.reply(200, [{"planned_date": "2026-03-04"}])
    fake_db.reply(200, [{**TASK_ROW, "status": "done", "completed_at": "2026-03-04T12:00:00+00:00"}])
    api.post(f"/todo/tasks/{TASK_ID}/complete", json={"today": "2026-03-04"})  # an ordinary task: no event
    assert seen == [("completed", "occ-1"), ("reopened", "occ-1")]
