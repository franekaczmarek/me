from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.apps.tasks.todo.dailies import HISTORY_DAYS, DailyRow, summarize
from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

TODAY = date(2026, 3, 4)  # Wednesday
DAILY_ID = "77777777-7777-7777-7777-777777777777"
ROW = {"id": DAILY_ID, "title": "Water", "weekdays": [1, 2, 3, 4, 5, 6, 7], "starts_on": "2026-01-01"}


def ago(*days: int) -> set[date]:
    return {TODAY - timedelta(d) for d in days}


def item(**fields) -> DailyRow:
    return DailyRow(**{**ROW, **fields})


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token()}"
    return client


# --- counting -----------------------------------------------------------------


def test_open_today_neither_breaks_the_streak_nor_lowers_the_rate() -> None:
    result = summarize(item(starts_on="2026-03-02"), ago(1, 2), TODAY)
    assert (result.streak, result.rate) == (2, 1.0)
    assert [d.status for d in result.week] == ["off", "off", "off", "off", "done", "done", "open"]
    assert result.week[-1].date == TODAY


def test_done_today_extends_the_streak() -> None:
    assert summarize(item(), ago(0, 1, 2, 4), TODAY).streak == 3


def test_a_skipped_day_ends_the_streak() -> None:
    assert summarize(item(), ago(2, 3), TODAY).streak == 0


def test_days_it_is_not_due_do_not_break_the_streak() -> None:
    # Mon and Wed only: done on the two last Mondays and the Wednesday between them.
    result = summarize(item(weekdays=[1, 3]), ago(2, 7, 9), TODAY)
    assert result.streak == 3
    assert [d.status for d in result.week] == ["off", "off", "off", "off", "done", "off", "open"]


def test_ticks_on_days_no_longer_due_are_ignored() -> None:
    result = summarize(item(weekdays=[3]), ago(1), TODAY)
    assert result.streak == 0
    assert result.week[-2].status == "off"


def test_rate_covers_the_last_30_days_only() -> None:
    # Today is open, so 29 days count; the tick 30 days ago is outside.
    assert summarize(item(), ago(1, 29, 30), TODAY).rate == round(2 / 29, 3)
    assert summarize(item(), ago(0), TODAY).rate == round(1 / 30, 3)


def test_no_rate_before_anything_counts() -> None:
    result = summarize(item(starts_on=TODAY), set(), TODAY)
    assert (result.streak, result.rate) == (0, None)


def test_streak_is_capped_by_the_history_window() -> None:
    assert summarize(item(starts_on="2020-01-01"), ago(*range(1000)), TODAY).streak == HISTORY_DAYS


# --- API ------------------------------------------------------------------------


def test_list(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{**ROW, "todo_daily_checks": [{"day": "2026-03-04"}, {"day": "2026-03-03"}]}])
    body = api.get("/todo/dailies", params={"today": "2026-03-04"}).json()
    assert body["today"] == "2026-03-04"
    assert (body["items"][0]["title"], body["items"][0]["streak"]) == ("Water", 2)
    assert len(fake_db.requests) == 1
    assert fake_db.last.url.params["todo_daily_checks.day"] == "gt.2025-01-28"


def test_create_defaults_to_every_day_from_today(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(201, [ROW])
    response = api.post("/todo/dailies", params={"today": "2026-03-04"}, json={"title": "  Water "})
    assert response.status_code == 201
    assert fake_db.last_json == {"title": "Water", "weekdays": [1, 2, 3, 4, 5, 6, 7], "starts_on": "2026-03-04"}


@pytest.mark.parametrize("body", [{"title": " "}, {"title": "x", "weekdays": []}, {"title": "x", "weekdays": [8]}, {}])
def test_invalid_create(api: TestClient, fake_db: FakeSupabase, body: dict) -> None:
    assert api.post("/todo/dailies", json=body).status_code == 422
    assert fake_db.requests == []


def test_update(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{**ROW, "weekdays": [1, 5]}])
    assert api.patch(f"/todo/dailies/{DAILY_ID}", json={"weekdays": [5, 1, 5]}).status_code == 200
    assert fake_db.last_json == {"weekdays": [1, 5]}


@pytest.mark.parametrize("body", [{}, {"title": None}, {"weekdays": None}, {"weekdays": []}])
def test_invalid_update(api: TestClient, fake_db: FakeSupabase, body: dict) -> None:
    assert api.patch(f"/todo/dailies/{DAILY_ID}", json=body).status_code == 422
    assert fake_db.requests == []


@pytest.mark.parametrize("day", ["2026-03-04", "2026-02-26"])  # today and the oldest day of the grid
def test_check_and_uncheck(api: TestClient, fake_db: FakeSupabase, day: str) -> None:
    url, params = f"/todo/dailies/{DAILY_ID}/checks/{day}", {"today": "2026-03-04"}
    fake_db.reply(200, [ROW])
    assert api.put(url, params=params).status_code == 204
    assert fake_db.last_json == {"daily_id": DAILY_ID, "day": day}
    assert "ignore-duplicates" in fake_db.last.headers["Prefer"]

    fake_db.reply(200, [ROW])
    assert api.delete(url, params=params).status_code == 204
    assert fake_db.last.method == "DELETE"
    assert fake_db.last.url.params["day"] == f"eq.{day}"


@pytest.mark.parametrize("method", ["PUT", "DELETE"])
@pytest.mark.parametrize("day", ["2026-03-05", "2026-02-25"])  # tomorrow, 7 days ago
def test_days_outside_the_grid_cannot_change(api: TestClient, fake_db: FakeSupabase, method: str, day: str) -> None:
    response = api.request(method, f"/todo/dailies/{DAILY_ID}/checks/{day}", params={"today": "2026-03-04"})
    assert response.status_code == 422
    assert fake_db.requests == []


@pytest.mark.parametrize("fields", [{"weekdays": [1]}, {"starts_on": "2026-03-05"}])
def test_days_it_is_not_due_cannot_be_ticked(api: TestClient, fake_db: FakeSupabase, fields: dict) -> None:
    fake_db.reply(200, [{**ROW, **fields}])
    response = api.put(f"/todo/dailies/{DAILY_ID}/checks/2026-03-04", params={"today": "2026-03-04"})
    assert response.status_code == 422
    assert len(fake_db.requests) == 1


def test_unknown_item(api: TestClient, fake_db: FakeSupabase) -> None:
    url = f"/todo/dailies/{DAILY_ID}"
    assert api.patch(url, json={"title": "x"}).status_code == 404
    assert api.delete(url).status_code == 404
    assert api.put(f"{url}/checks/2026-03-04", params={"today": "2026-03-04"}).status_code == 404


def test_login_required(client: TestClient) -> None:
    assert client.get("/todo/dailies").status_code == 401
