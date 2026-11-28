import json
from datetime import date
from uuid import UUID

from app.apps.life.public import TimelineEntry, delete_timeline_entry, save_timeline_entry
import httpx
import pytest

from app.core.supabase import Supabase
from tests.fake_supabase import FakeSupabase

ENTRY_ID = UUID("77777777-7777-7777-7777-777777777777")


@pytest.fixture
def fake_db() -> FakeSupabase:
    return FakeSupabase()


def db_for(fake: FakeSupabase) -> Supabase:
    http = httpx.Client(base_url="https://db.test", transport=httpx.MockTransport(fake.handle))
    return Supabase(http, "token", "user-1")


def test_a_single_day_has_no_end_and_a_longer_one_is_a_period() -> None:
    day = TimelineEntry("Wedding", date(2026, 6, 20), date(2026, 6, 20)).row()
    assert (day["start_date"], day["end_date"], day["end_precision"]) == ("2026-06-20", None, None)
    period = TimelineEntry("Trip", date(2026, 6, 20), date(2026, 6, 27), "Rome").row()
    assert period == {
        "title": "Trip",
        "description": "Rome",
        "start_date": "2026-06-20",
        "start_precision": "day",
        "end_date": "2026-06-27",
        "end_precision": "day",
    }


def test_save_creates_an_entry_when_there_is_none(fake_db: FakeSupabase) -> None:
    fake_db.reply(201, [{"id": str(ENTRY_ID)}])
    assert save_timeline_entry(db_for(fake_db), TimelineEntry("Wedding", date(2026, 6, 20))) == str(ENTRY_ID)
    assert fake_db.last.method == "POST"
    assert json.loads(fake_db.last.content)["title"] == "Wedding"


def test_save_updates_an_existing_entry(fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"id": str(ENTRY_ID)}])
    assert save_timeline_entry(db_for(fake_db), TimelineEntry("Wedding", date(2026, 6, 20)), ENTRY_ID) == str(ENTRY_ID)
    assert (fake_db.last.method, fake_db.last.url.params["id"]) == ("PATCH", f"eq.{ENTRY_ID}")


def test_save_recreates_an_entry_deleted_on_the_timeline(fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [])
    fake_db.reply(201, [{"id": "88888888-8888-8888-8888-888888888888"}])
    assert save_timeline_entry(db_for(fake_db), TimelineEntry("Wedding", date(2026, 6, 20)), ENTRY_ID).startswith("8888")
    assert [r.method for r in fake_db.requests] == ["PATCH", "POST"]


def test_delete_removes_the_entry(fake_db: FakeSupabase) -> None:
    fake_db.reply(204)
    delete_timeline_entry(db_for(fake_db), ENTRY_ID)
    assert (fake_db.last.method, fake_db.last.url.params["id"]) == ("DELETE", f"eq.{ENTRY_ID}")
