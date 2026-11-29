from datetime import UTC, date, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.apps.tasks.todo.leaderboard import period_start, rank
from app.apps.tasks.todo.schemas import Task
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

ME = "11111111-1111-1111-1111-111111111111"
JULIA = "22222222-2222-2222-2222-222222222222"
HOME = "33333333-3333-3333-3333-333333333333"
TODAY = date(2026, 3, 4)  # Wednesday
MEMBERS = [
    {"user_id": ME, "role": "owner", "color": "#ff7a6b", "joined_at": "", "display_name": "Franek", "email": "f@x.pl"},
    {"user_id": JULIA, "role": "member", "color": "#56a8f5", "joined_at": "", "display_name": None, "email": "julia@x.pl"},
]


def done(by: str | None, day: date, *, planned: date | None = None, minutes: int | None = None, shared: bool = True) -> Task:
    return Task(
        id=uuid4(), title="t", notes="", planned_date=planned or day, deadline=None, duration_min=minutes,
        priority="normal", fixed_day=False, status="done",
        completed_at=datetime(day.year, day.month, day.day, 12, tzinfo=UTC),
        first_planned_date=planned or day, postponed_count=0, routine_id=None, occurrence_date=None, position=0,
        created_at=datetime(2026, 3, 1, tzinfo=UTC), household_id=HOME if shared else None, completed_by=by,
    )


def test_period_start() -> None:
    assert period_start(TODAY, "week") == date(2026, 3, 2)
    assert period_start(TODAY, "month") == date(2026, 3, 1)
    assert period_start(date(2026, 3, 2), "week") == date(2026, 3, 2)


def test_rank_counts_shared_tasks_by_who_ticked_them_off() -> None:
    tasks = [
        done(JULIA, TODAY, minutes=30),
        done(JULIA, date(2026, 3, 3), planned=date(2026, 3, 2)),  # late
        done(ME, TODAY, minutes=90),
        done(ME, TODAY, shared=False),  # private: never counts
        done(JULIA, date(2026, 2, 27)),  # before the week
    ]
    people = rank(tasks, MEMBERS, ME, date(2026, 3, 2), TODAY)
    assert [(p.name, p.done, p.minutes, p.on_time, p.on_time_rate, p.is_me) for p in people] == [
        ("julia", 2, 30, 1, 0.5, False),
        ("Franek", 1, 90, 1, 1.0, True),
    ]


def test_everyone_shows_even_with_nothing_done_and_ties_go_by_minutes_then_name() -> None:
    people = rank([], MEMBERS, ME, date(2026, 3, 2), TODAY)
    assert [(p.name, p.done, p.on_time_rate) for p in people] == [("Franek", 0, None), ("julia", 0, None)]
    tied = rank([done(ME, TODAY, minutes=10), done(JULIA, TODAY, minutes=20)], MEMBERS, ME, date(2026, 3, 2), TODAY)
    assert [p.name for p in tied] == ["julia", "Franek"]


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token(user_id=ME)}"
    return client


def test_leaderboard_endpoint(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, MEMBERS)
    fake_db.reply(200, [done(JULIA, TODAY).model_dump(mode="json")])
    body = api.get("/todo/leaderboard", params={"today": "2026-03-04", "period": "month"}).json()
    assert (body["period"], body["start"], body["end"]) == ("month", "2026-03-01", "2026-03-04")
    assert [(p["name"], p["done"]) for p in body["people"]] == [("julia", 1), ("Franek", 0)]
    tasks = fake_db.requests[1]
    assert (tasks.url.params["household_id"], tasks.url.params["status"]) == ("not.is.null", "eq.done")
    assert tasks.url.params["completed_at"] == "gte.2026-02-28T00:00:00Z"


def test_without_a_household_nobody_is_listed(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [])
    fake_db.reply(200, [])
    assert api.get("/todo/leaderboard", params={"today": "2026-03-04"}).json()["people"] == []


def test_leaderboard_rejects_unknown_periods(api: TestClient, fake_db: FakeSupabase) -> None:
    assert api.get("/todo/leaderboard", params={"period": "year"}).status_code == 422
