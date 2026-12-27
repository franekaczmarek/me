import json

import pytest
from fastapi.testclient import TestClient

from tests.apps.tasks.todo.test_router import TASK_ROW, USER_ID
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

PLAN = "11111111-1111-1111-1111-111111111111"
NOW = {"today": "2027-01-04", "now": "18:07"}  # Monday


def ident(n: int) -> str:
    return f"00000000-0000-0000-0000-{n:012d}"


def task(n: int, title: str, planned: str | None, **fields) -> dict:
    return {**TASK_ROW, "id": ident(n), "title": title, "planned_date": planned, "duration_min": 30, **fields}


def plan(starts: str = "2027-01-01") -> dict:
    def block(n: int, weekday: int, kind: str, title: str, start: int, end: int) -> dict:
        return {"id": ident(n), "weekday": weekday, "kind": kind, "title": title, "start_min": start, "end_min": end, "fixed": True}

    blocks = [block(100 + d, d, "chores", "Chores", 1080, 1200) for d in range(1, 8)]
    blocks += [block(200, 1, "study", "Study", 960, 1020), block(201, 1, "reading", "Reading", 1300, 1330)]
    return {"id": PLAN, "starts_on": starts, "ends_on": None, "blocks": blocks, "overrides": []}


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token(user_id=USER_ID)}"
    return client


def load(fake_db: FakeSupabase, tasks: list[dict], days_off: list[dict] | None = None, events: list | None = None, plans=None) -> None:
    """Replies in the order they are read: tasks, schedule, days off, events, plans."""
    for rows in (tasks, [], days_off or [], events or [], [plan()] if plans is None else plans):
        fake_db.reply(200, rows)


def test_hours_after_now_around_what_is_there(api: TestClient, fake_db: FakeSupabase) -> None:
    load(fake_db, [
        task(1, "Has an hour", "2027-01-04", planned_time="19:00:00"),
        task(2, "Inbox", None, duration_min=None),
        task(3, "Overdue", "2027-01-02", priority="high"),
        task(4, "Old routine", "2027-01-02", routine_id=ident(50), occurrence_date="2027-01-02"),
        task(5, "For someone else", None, household_id=ident(60), assignee_id=ident(61)),
    ])
    found = api.post("/calendar/task-slots", json=NOW).json()
    assert found["has_plan"] is True and found["unplaced"] == []
    assert [(c["title"], c["to_date"], c["to_time"], c["estimated"]) for c in found["changes"]] == [
        ("Overdue", "2027-01-04", "18:10:00", False), ("Inbox", "2027-01-05", "18:00:00", True),
    ]
    assert fake_db.requests[0].url.params["source_app"] == "is.null"
    assert {r.method for r in fake_db.requests} == {"GET"}


def test_events_take_chores_time(api: TestClient, fake_db: FakeSupabase) -> None:
    event = {
        "id": ident(70), "title": "Dentist", "notes": "", "location": "", "color": "#56a8f5", "start_date": "2027-01-04",
        "end_date": "2027-01-04", "start_time": "18:00:00", "end_time": "19:20:00", "recurrence": "none",
        "recurrence_until": None, "add_to_timeline": False, "timeline_event_id": None,
    }
    load(fake_db, [task(1, "A", "2027-01-04")], events=[event])
    assert api.post("/calendar/task-slots", json=NOW).json()["changes"][0]["to_time"] == "19:20:00"


def test_without_a_plan_nothing_is_proposed(api: TestClient, fake_db: FakeSupabase) -> None:
    load(fake_db, [task(1, "A", None)], plans=[])
    assert api.post("/calendar/task-slots", json=NOW).json() == {"has_plan": False, "changes": [], "unplaced": []}


def test_days_before_the_plan_keep_their_tasks(api: TestClient, fake_db: FakeSupabase) -> None:
    load(fake_db, [task(1, "Before", "2027-01-05"), task(2, "Inbox", None)], plans=[plan("2027-01-07")])
    changes = api.post("/calendar/task-slots", json=NOW).json()["changes"]
    assert [(c["title"], c["to_date"]) for c in changes] == [("Inbox", "2027-01-07")]


SICK = [{"id": ident(80), "start_date": "2027-01-04", "end_date": "2027-01-05", "label": "", "kind": "sick"}]


def test_sick_days_let_go_of_study_and_move_tasks_after(api: TestClient, fake_db: FakeSupabase) -> None:
    load(fake_db, [
        task(1, "Move me", "2027-01-04", planned_time="18:00:00"),
        task(2, "Fixed", "2027-01-04", fixed_day=True),
        task(3, "There already", "2027-01-06", duration_min=100),
        task(4, "Due", "2027-01-05", deadline="2027-01-05"),
    ], days_off=SICK)
    body = NOW | {"start": "2027-01-04", "end": "2027-01-05"}
    found = api.post("/calendar/sick-days/proposal", json=body).json()
    assert [(b["title"], b["day"]) for b in found["blocks"]] == [
        ("Study", "2027-01-04"), ("Chores", "2027-01-04"), ("Chores", "2027-01-05"),
    ]
    # Wednesday is full with its own task.
    assert [(c["title"], c["to_date"], c["to_time"]) for c in found["changes"]] == [("Move me", "2027-01-07", "18:00:00")]
    assert [(u["title"], u["reason"]) for u in found["unplaced"]] == [("Due", "No room before its deadline")]


def test_sick_days_without_a_plan_move_tasks_by_day(api: TestClient, fake_db: FakeSupabase) -> None:
    load(fake_db, [task(1, "A", "2027-01-04"), task(2, "There already", "2027-01-06", duration_min=170)], days_off=SICK, plans=[])
    found = api.post("/calendar/sick-days/proposal", json=NOW | {"start": "2027-01-04", "end": "2027-01-05"}).json()
    assert found["blocks"] == []
    assert [(c["to_date"], c["to_time"]) for c in found["changes"]] == [("2027-01-07", None)]


def test_past_sick_days_change_nothing(api: TestClient, fake_db: FakeSupabase) -> None:
    found = api.post("/calendar/sick-days/proposal", json=NOW | {"start": "2026-12-01", "end": "2026-12-03"})
    assert found.json() == {"blocks": [], "changes": [], "unplaced": []} and fake_db.requests == []
    assert api.post("/calendar/sick-days/proposal", json=NOW | {"start": "2027-01-05", "end": "2027-01-04"}).status_code == 422


def test_apply(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"id": ident(1)}])
    fake_db.reply(200, [])  # done in the meantime
    changes = [
        {"task_id": ident(1), "to_date": "2027-01-04", "to_time": "18:10:00"},
        {"task_id": ident(2), "to_date": "2027-01-05"},
    ]
    assert api.post("/calendar/task-slots/apply", json={"today": "2027-01-04", "changes": changes}).json() == {"applied": 1}
    first, second = fake_db.requests
    assert json.loads(first.content) == {"planned_date": "2027-01-04", "planned_time": "18:10:00"}
    assert json.loads(second.content) == {"planned_date": "2027-01-05", "planned_time": None}
    assert first.url.params["status"] == "eq.open" and "fixed_day.eq.false" in first.url.params["or"]
    past = {"today": "2027-01-06", "changes": changes}
    assert api.post("/calendar/task-slots/apply", json=past).status_code == 422
    assert api.post("/calendar/task-slots/apply", json={"today": "2027-01-04", "changes": []}).json() == {"applied": 0}
