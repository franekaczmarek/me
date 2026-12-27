from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.apps.tasks.calendar.absences import CHANGED, cut_out, kind_by_day
from app.apps.tasks.calendar.capacity import DEFAULT_SCHEDULE, DayOff, capacity_minutes, day_off_on, is_work_day
from app.ecosystem import events
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

ID = "88888888-8888-8888-8888-888888888888"
MON, TUE, WED = date(2026, 3, 2), date(2026, 3, 3), date(2026, 3, 4)


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token()}"
    return client


@pytest.fixture
def changes() -> list[tuple[date, date]]:
    seen: list[tuple[date, date]] = []
    events.subscribe(CHANGED, lambda db, start, end: seen.append((start, end)))
    return seen


def row(start: date, end: date, kind: str = "sick") -> dict:
    return {"id": ID, "start_date": str(start), "end_date": str(end), "label": "Flu", "kind": kind}


def test_a_sick_day_leaves_no_time_for_tasks() -> None:
    assert capacity_minutes(MON, DEFAULT_SCHEDULE, [DayOff(MON, MON, kind="sick")]) == 0
    assert capacity_minutes(MON, DEFAULT_SCHEDULE, [DayOff(MON, MON, kind="unpaid")]) == 360
    assert not is_work_day(MON, DEFAULT_SCHEDULE, [DayOff(MON, MON, kind="sick")])


def test_sick_leave_wins_over_other_absences_that_day() -> None:
    off = [DayOff(MON, WED, "Trip"), DayOff(TUE, TUE, "Flu", "sick"), DayOff(MON, TUE, "", "unpaid")]
    assert day_off_on(TUE, off).label == "Flu"
    assert day_off_on(date(2026, 3, 5), off) is None
    assert kind_by_day(off, MON, WED) == {MON: "unpaid", TUE: "sick", WED: "day_off"}
    assert kind_by_day(off, WED, WED) == {WED: "day_off"}


def test_cut_out() -> None:
    assert cut_out(MON, WED, TUE) == [(MON, MON), (WED, WED)]
    assert cut_out(MON, WED, MON) == [(TUE, WED)]
    assert cut_out(MON, WED, WED) == [(MON, TUE)]
    assert cut_out(MON, MON, MON) == []


def test_a_middle_day_becomes_normal_again(api: TestClient, fake_db: FakeSupabase, changes: list) -> None:
    fake_db.reply(200, [row(MON, WED)])
    assert api.put(f"/calendar/days/{TUE}/off", json={"kind": None}).status_code == 204
    assert [r.method for r in fake_db.requests] == ["GET", "POST", "PATCH"]
    assert b'"start_date":"2026-03-04","end_date":"2026-03-04","label":"Flu","kind":"sick"' in fake_db.requests[1].content.replace(b" ", b"")
    assert fake_db.last_json == {"start_date": "2026-03-02", "end_date": "2026-03-02"}
    assert changes == [(TUE, TUE)]


def test_one_day_changes_kind(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [row(MON, MON, "day_off")])
    assert api.put(f"/calendar/days/{MON}/off", json={"kind": "sick"}).status_code == 204
    assert [r.method for r in fake_db.requests] == ["GET", "DELETE", "POST"]
    assert fake_db.last_json == {"start_date": "2026-03-02", "end_date": "2026-03-02", "label": "", "kind": "sick"}


def test_unknown_kinds_are_refused(api: TestClient, fake_db: FakeSupabase) -> None:
    assert api.put(f"/calendar/days/{MON}/off", json={"kind": "party"}).status_code == 422
    assert api.post("/calendar/days-off", json={"start_date": str(MON), "end_date": str(MON), "kind": "x"}).status_code == 422
    assert fake_db.requests == []


def test_adding_and_removing_tells_other_apps(api: TestClient, fake_db: FakeSupabase, changes: list) -> None:
    fake_db.reply(201, [row(MON, WED)])
    api.post("/calendar/days-off", json={"start_date": str(MON), "end_date": str(WED), "kind": "sick"})
    fake_db.reply(200, [row(MON, WED)])
    api.delete(f"/calendar/days-off/{ID}")
    assert changes == [(MON, WED), (MON, WED)]
