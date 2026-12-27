import json

import pytest
from fastapi.testclient import TestClient

from tests.apps.tasks.calendar.test_scheduling import ident, plan, task
from tests.apps.tasks.todo.test_router import USER_ID
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

NOW = {"today": "2027-01-04", "now": "18:07"}  # Monday; Study was 16:00–17:00, Chores 18:00–20:00
ON = {"ranking": ["study", "chores", "activity", "reading", "leisure"], "auto": True, "since": "2027-01-04T08:00:00"}
GROUP = ident(900)
LOGGED = {
    "group_id": GROUP, "key": "block:x:2027-01-03:10", "kind": "study", "title": "Study", "from_day": "2027-01-03", "from_min": 960,
    "to_day": "2027-01-04", "to_min": 1210, "reason": "Not done in time", "created_at": "2027-01-04T17:07:00+00:00",
    "seen_at": None, "undone_at": None,
}


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token(user_id=USER_ID)}"
    return client


def load(fake_db: FakeSupabase, priorities: dict | None = ON, plans: list | None = None, tasks: list | None = None, history: list | None = None) -> None:
    """Replies in the order they are read: priorities, plans, days off, events, tasks, history."""
    for rows in ([priorities] if priorities else [], [plan()] if plans is None else plans, [], [], tasks or [], history or []):
        fake_db.reply(200, rows)


def test_moves_what_was_missed_and_shows_it(api: TestClient, fake_db: FakeSupabase) -> None:
    load(fake_db)
    fake_db.reply(200, True)
    fake_db.reply(200, [LOGGED, {**LOGGED, "group_id": ident(901), "seen_at": "2027-01-04T18:00:00Z"}])
    found = api.post("/calendar/replan", json=NOW).json()
    assert (found["auto"], found["changed"], found["unplaced"]) == (True, True, [])
    assert [(g["id"], [c["title"] for c in g["changes"]]) for g in found["groups"]] == [(GROUP, ["Study"])]
    saved = json.loads(fake_db.requests[-2].content)["p_changes"]
    assert [(c["title"], c["from_day"], c["to_day"], c["to_min"], c["seq"]) for c in saved] == [("Study", "2027-01-04", "2027-01-04", 1210, 0)]


def test_another_tab_was_first(api: TestClient, fake_db: FakeSupabase) -> None:
    load(fake_db)
    fake_db.reply(200, False)
    fake_db.reply(200, [LOGGED])
    found = api.post("/calendar/replan", json=NOW).json()
    assert found["changed"] is False and len(found["groups"]) == 1


def test_the_first_run_leaves_the_past_alone(api: TestClient, fake_db: FakeSupabase) -> None:
    load(fake_db, priorities=None)
    assert api.post("/calendar/replan", json=NOW).json() == {"auto": True, "changed": False, "groups": [], "unplaced": []}
    assert (fake_db.last.method, fake_db.last_json) == ("POST", {"since": "2027-01-04T18:07:00"})


def test_switched_off_or_without_a_plan_nothing_is_saved(api: TestClient, fake_db: FakeSupabase) -> None:
    load(fake_db, priorities={**ON, "auto": False}, history=[LOGGED])
    found = api.post("/calendar/replan", json=NOW).json()
    assert (found["auto"], found["changed"], len(found["groups"])) == (False, False, 1)
    load(fake_db, plans=[])
    assert api.post("/calendar/replan", json=NOW).json()["changed"] is False
    assert {r.method for r in fake_db.requests} == {"GET"}


def test_other_peoples_tasks_are_ignored(api: TestClient, fake_db: FakeSupabase) -> None:
    theirs = task(1, "Theirs", "2027-01-04", planned_time="10:00:00", household_id=ident(60), assignee_id=ident(61))
    load(fake_db, plans=[plan()], tasks=[theirs])
    api.post("/calendar/replan", json=NOW)
    assert [c["title"] for c in json.loads(fake_db.requests[-2].content)["p_changes"]] == ["Study"]


def test_undo_and_seen(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, 2)
    assert api.post(f"/calendar/replan/{GROUP}/undo").json() == {"restored": 2}
    fake_db.reply_with(lambda r: __import__("httpx").Response(200, content=b"null"))
    assert api.post(f"/calendar/replan/{GROUP}/undo").status_code == 404
    assert api.post("/calendar/replan/seen").status_code == 204
    assert fake_db.last.url.params["seen_at"] == "is.null"


def test_priorities(api: TestClient, fake_db: FakeSupabase) -> None:
    assert api.get("/calendar/priorities").json() == {"ranking": ["chores", "study", "activity", "reading", "leisure"], "auto": True}
    body = {**NOW, "ranking": ON["ranking"], "auto": True}
    for current, since in ((ON, ON["since"]), ({**ON, "auto": False}, "2027-01-04T18:07:00")):
        fake_db.reply(200, [current])
        assert api.put("/calendar/priorities", json=body).json() == {"ranking": ON["ranking"], "auto": True}
        assert fake_db.last_json["since"] == since
    for bad in (["study"], ["study"] * 5, [*ON["ranking"][:4], "work"]):
        assert api.put("/calendar/priorities", json={**body, "ranking": bad}).status_code == 422
