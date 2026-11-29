import json
from datetime import date

import httpx

from app.apps.tasks.public import LinkedTask, delete_linked_tasks, set_linked_task_done, upsert_linked_tasks
from app.core.supabase import Supabase
from tests.fake_supabase import FakeSupabase


def db_for(fake: FakeSupabase) -> Supabase:
    return Supabase(httpx.Client(base_url="https://db.test", transport=httpx.MockTransport(fake.handle)), "t", "u")


def test_upsert_sends_all_tasks_in_one_request_keyed_by_source() -> None:
    fake = FakeSupabase()
    fake.reply(201, [{"id": "t1", "source_ref": "r1"}])
    ids = upsert_linked_tasks(db_for(fake), "budget", {"r1": LinkedTask("Pay rent", date(2026, 3, 7), date(2026, 3, 10))})
    assert ids == {"r1": "t1"}
    request = fake.last
    assert request.url.params["on_conflict"] == "source_app,source_ref"
    assert "merge-duplicates" in request.headers["Prefer"]
    [row] = json.loads(request.content)
    assert (row["source_app"], row["source_ref"], row["planned_date"], row["assignee_id"]) == ("budget", "r1", "2026-03-07", None)
    assert "status" not in row  # done tasks stay done
    assert upsert_linked_tasks(db_for(fake), "budget", {}) == {}


def test_an_assignee_needs_a_household() -> None:
    row = LinkedTask("x", None, assignee_id="u2").row("budget", "r")
    assert row["assignee_id"] is None
    shared = LinkedTask("x", None, household_id="h", assignee_id="u2").row("budget", "r")
    assert (shared["household_id"], shared["assignee_id"]) == ("h", "u2")


def test_delete_keeps_done_tasks_and_done_ticks_on_a_day() -> None:
    fake = FakeSupabase()
    delete_linked_tasks(db_for(fake), "budget", ["a", "b"])
    assert (fake.last.url.params["source_ref"], fake.last.url.params["status"]) == ("in.(a,b)", "neq.done")
    delete_linked_tasks(db_for(fake), "budget", [])
    assert len(fake.requests) == 1
    set_linked_task_done(db_for(fake), "budget", "a", True, date(2026, 3, 9))
    assert json.loads(fake.last.content) == {"status": "done", "completed_at": "2026-03-09T12:00:00+00:00"}
    set_linked_task_done(db_for(fake), "budget", "a", False)
    assert json.loads(fake.last.content) == {"status": "open", "completed_at": None}
