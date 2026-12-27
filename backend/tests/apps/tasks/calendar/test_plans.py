import json

import pytest
from fastapi.testclient import TestClient

from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

PLAN = "11111111-1111-1111-1111-111111111111"
OTHER = "22222222-2222-2222-2222-222222222222"
BLOCK = "33333333-3333-3333-3333-333333333333"
FORM = {
    "sleep_start": "23:00", "sleep_end": "07:00",
    "work": [{"days": [3, 1, 1], "start": "09:00", "end": "17:00", "commute_min": 30}],
    "items": [{"title": "Tidy up", "kind": "chores", "minutes": 60, "days": [1]}],
}
BODY = {"name": "January", "starts_on": "2027-01-04", "ends_on": "2027-01-31", "form": FORM}


def saved(plan_id: str, name: str, starts: str, ends: str | None) -> dict:
    return {"id": plan_id, "name": name, "starts_on": starts, "ends_on": ends, "form": FORM}


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token()}"
    return client


def test_preview_lays_out_the_week_and_saves_nothing(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [saved(OTHER, "Autumn", "2026-09-01", None)])
    found = api.post("/calendar/plans/preview", json=BODY).json()
    monday = [b for b in found["blocks"] if b["weekday"] == 1]
    assert [b["title"] for b in monday] == ["Sleep", "Commute", "Work", "Commute home", "Tidy up", "Sleep"]
    assert found["conflicts"] == []
    assert found["days"][0]["minutes"]["work"] == 480 and found["days"][1]["free_min"] == 960
    assert found["shortens"]["name"] == "Autumn" and found["blocked_by"] is None
    assert [r.method for r in fake_db.requests] == ["GET"]


def test_a_running_plan_is_shortened_only_after_a_yes(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [saved(OTHER, "Autumn", "2026-09-01", None)])
    answer = api.post("/calendar/plans", json=BODY)
    assert (answer.status_code, answer.json()["detail"]) == (409, "“Autumn” is still running on 2027-01-04")

    fake_db.reply(200, [saved(OTHER, "Autumn", "2026-09-01", None)])
    fake_db.reply(200, PLAN)
    created = api.post("/calendar/plans", json=BODY | {"shorten_previous": True})
    assert (created.status_code, created.json()["id"]) == (201, PLAN)
    sent = fake_db.last_json
    assert (sent["p_id"], sent["p_starts_on"], sent["p_ends_on"]) == (None, "2027-01-04", "2027-01-31")
    assert {b["key"] for b in sent["p_blocks"] if b["weekday"] == 1} >= {"work:work", "chores:tidy up"}


def test_a_later_plan_is_never_touched(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [saved(OTHER, "Holidays", "2027-01-20", None)])
    answer = api.post("/calendar/plans", json=BODY | {"shorten_previous": True})
    assert answer.status_code == 409 and "“Holidays” starts on 2027-01-20" in answer.json()["detail"]


def test_a_plan_is_not_in_its_own_way(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [saved(PLAN, "January", "2027-01-01", None)])
    fake_db.reply(200, PLAN)
    assert api.put(f"/calendar/plans/{PLAN}", json=BODY).status_code == 200
    fake_db.reply(200, [])
    fake_db.reply(200, None)  # nothing was updated: no such plan
    assert api.put(f"/calendar/plans/{PLAN}", json=BODY).status_code == 404


@pytest.mark.parametrize("bad", [
    {"ends_on": "2027-01-01"},
    {"name": " "},
    {"form": FORM | {"sleep_end": "23:00"}},
    {"form": FORM | {"work": [{"days": [1], "start": "22:00", "end": "06:00"}]}},
    {"form": FORM | {"work": [{"days": [], "start": "09:00", "end": "17:00"}]}},
    {"form": FORM | {"items": [{"title": "x", "kind": "sleep", "minutes": 60}]}},
])
def test_bad_forms_are_refused(api: TestClient, fake_db: FakeSupabase, bad: dict) -> None:
    assert api.post("/calendar/plans/preview", json=BODY | bad).status_code == 422
    assert fake_db.requests == []


def test_plan_days(api: TestClient, fake_db: FakeSupabase) -> None:
    block = {"id": BLOCK, "weekday": 1, "kind": "work", "title": "Work", "start_min": 540, "end_min": 1020, "fixed": True}
    study = {**block, "id": OTHER, "kind": "study", "title": "Study", "start_min": 1030, "end_min": 1090}
    fake_db.reply(200, [{"id": PLAN, "starts_on": "2027-01-04", "ends_on": "2027-01-11", "blocks": [block, study], "overrides": []}])
    fake_db.reply(200, [{"id": "x", "start_date": "2027-01-11", "end_date": "2027-01-11", "label": "", "kind": "sick"}])
    days = api.get("/calendar/plan-days", params={"start": "2027-01-03", "end": "2027-01-12"}).json()
    assert [d["date"] for d in days] == [f"2027-01-{n:02d}" for n in range(4, 12)]
    assert [b["title"] for b in days[0]["blocks"]] == ["Work", "Study"]
    assert [b["title"] for b in days[-1]["blocks"]] == ["Study"]
    assert days[0]["free_min"] == 540 + 350 and days[0]["break_min"] == 10
    assert api.get("/calendar/plan-days", params={"start": "2027-01-03", "end": "2027-01-01"}).status_code == 422


def test_changing_a_block(api: TestClient, fake_db: FakeSupabase) -> None:
    times = {"start_min": 540, "end_min": 1050}
    fake_db.reply(200, [{"id": BLOCK}])
    assert api.put(f"/calendar/plan-blocks/{BLOCK}", json=times).status_code == 204
    assert fake_db.last_json == times

    for change, sent in (({"time": times}, times), ({"time": None}, {"start_min": None, "end_min": None})):
        fake_db.reply(200, [{"plan_id": PLAN, "weekday": 1, "kind": "study"}])
        assert api.put(f"/calendar/plan-blocks/{BLOCK}/days/2027-01-04", json=change).status_code == 204
        assert json.loads(fake_db.last.content) == [{"plan_id": PLAN, "block_id": BLOCK, "day": "2027-01-04", **sent}]

    fake_db.reply(200, [{"plan_id": PLAN, "weekday": 1, "kind": "study"}])
    assert api.put(f"/calendar/plan-blocks/{BLOCK}/days/2027-01-05", json={"time": times}).status_code == 422
    assert api.put(f"/calendar/plan-blocks/{BLOCK}", json=times).status_code == 404
    assert api.put(f"/calendar/plan-blocks/{BLOCK}", json={"start_min": 600, "end_min": 600}).status_code == 422
    fake_db.reply(200, [{"plan_id": PLAN, "weekday": 1, "kind": "study"}])
    assert api.delete(f"/calendar/plan-blocks/{BLOCK}/days/2027-01-04").status_code == 204


def test_the_way_home_follows_longer_work(api: TestClient, fake_db: FakeSupabase) -> None:
    def block(n: int, kind: str, start: int, end: int) -> dict:
        return {"id": f"{n:08d}-0000-0000-0000-000000000000", "weekday": 1, "kind": kind, "title": kind, "start_min": start, "end_min": end, "fixed": True}

    ready, there, work, home = block(1, "prep", 480, 510), block(2, "commute", 510, 540), block(3, "work", 540, 1020), block(4, "commute", 1020, 1050)
    week = {"id": PLAN, "starts_on": "2027-01-04", "ends_on": None, "blocks": [ready, there, work, home], "overrides": []}
    url = f"/calendar/plan-blocks/{work['id']}"

    def sent(times: dict) -> dict:
        fake_db.reply(200, [{"plan_id": PLAN, "weekday": 1, "kind": "work"}])
        fake_db.reply(200, [week])
        assert api.put(f"{url}/days/2027-01-04", json={"time": times}).status_code == 204
        return {r["block_id"][:8]: (r["start_min"], r["end_min"]) for r in fake_db.last_json}

    assert sent({"start_min": 540, "end_min": 1050}) == {"00000003": (540, 1050), "00000004": (1050, 1080)}
    assert sent({"start_min": 600, "end_min": 1020}) == {"00000003": (600, 1020), "00000002": (570, 600), "00000001": (540, 570)}

    # Every week, too.
    fake_db.reply(200, [week])
    fake_db.reply(200, [{"id": work["id"]}])
    assert api.put(url, params={"day": "2027-01-04"}, json={"start_min": 540, "end_min": 1050}).status_code == 204
    assert fake_db.last_json == {"start_min": 1050, "end_min": 1080}


def test_ticking_off(api: TestClient, fake_db: FakeSupabase) -> None:
    url = f"/calendar/plan-blocks/{BLOCK}/days/2027-01-04/done"
    fake_db.reply(200, [{"plan_id": PLAN, "weekday": 1, "kind": "study"}])
    fake_db.reply(201)
    fake_db.reply(200, [{"id": OTHER, "checks": None}])  # made up for on another day: not needed any more
    assert api.put(url).status_code == 204
    assert (fake_db.last.method, fake_db.last.url.params["id"]) == ("DELETE", f"eq.{OTHER}")
    assert api.delete(url).status_code == 204
    fake_db.reply(200, [{"plan_id": PLAN, "weekday": 2, "kind": "study"}])
    assert api.put(url).status_code == 422
    for method in ("PUT", "DELETE"):
        assert api.request(method, f"/calendar/plan-extras/{OTHER}/done").status_code == 204
    assert api.delete(f"/calendar/plan-extras/{OTHER}").status_code == 404
    assert api.put(f"/calendar/plan-blocks/{BLOCK}/importance", json={"importance": "top"}).status_code == 422
