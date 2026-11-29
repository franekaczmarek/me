import json

import pytest
from fastapi.testclient import TestClient

from tests.conftest import make_token
from tests.fake_supabase import FakeSupabase

ME = "11111111-1111-1111-1111-111111111111"
PARTNER = "22222222-2222-2222-2222-222222222222"
HOME = "33333333-3333-3333-3333-333333333333"
CODE = "abcDEF123_-xyz12"

HOUSEHOLD = [{"id": HOME, "name": "Home"}]
MEMBERS = [
    {"user_id": ME, "role": "owner", "color": "#ff7a6b", "joined_at": "2026-11-01T10:00:00+00:00",
     "display_name": "Franek", "email": "me@example.com"},
    {"user_id": PARTNER, "role": "member", "color": "#56a8f5", "joined_at": "2026-11-02T10:00:00+00:00",
     "display_name": None, "email": "julia.k@example.com"},
]
INVITES = [{"code": CODE, "created_at": "2026-11-03T10:00:00+00:00", "expires_at": "2026-11-10T10:00:00+00:00"}]


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token(user_id=ME)}"
    return client


def reply_household(fake_db: FakeSupabase, members: list[dict] = MEMBERS) -> None:
    fake_db.reply(200, HOUSEHOLD)
    fake_db.reply(200, members)
    fake_db.reply(200, INVITES)


def test_households_require_a_token(client: TestClient, fake_db: FakeSupabase) -> None:
    assert client.get("/households/me").status_code == 401
    assert fake_db.requests == []


def test_no_household_reads_as_null(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [])
    fake_db.reply(200, [])
    fake_db.reply(200, [])
    response = api.get("/households/me")
    assert (response.status_code, response.json()) == (200, None)


def test_my_household_lists_members_with_names_and_open_invites(api: TestClient, fake_db: FakeSupabase) -> None:
    reply_household(fake_db)
    body = api.get("/households/me").json()
    assert (body["name"], body["my_role"]) == ("Home", "owner")
    assert [(m["name"], m["is_me"], m["color"]) for m in body["members"]] == [
        ("Franek", True, "#ff7a6b"),
        ("julia.k", False, "#56a8f5"),  # no display name: the start of the email
    ]
    assert [i["code"] for i in body["invites"]] == [CODE]
    invites = fake_db.requests[2]
    assert invites.url.params["used_by"] == "is.null"
    assert invites.url.params["expires_at"].startswith("gte.")
    assert fake_db.requests[1].url.path == "/rest/v1/rpc/household_member_list"


def test_create_household_calls_the_database_function(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, HOME)
    reply_household(fake_db, MEMBERS[:1])
    response = api.post("/households", json={"name": "  Home  "})
    assert response.status_code == 201
    create = fake_db.requests[0]
    assert (create.url.path, json.loads(create.content)) == ("/rest/v1/rpc/create_household", {"p_name": "Home"})


@pytest.mark.parametrize("name", ["", "   ", "x" * 61])
def test_household_names_are_checked(api: TestClient, fake_db: FakeSupabase, name: str) -> None:
    assert api.post("/households", json={"name": name}).status_code == 422
    assert fake_db.requests == []


def test_database_refusals_reach_the_user(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(400, {"code": "HH409", "message": "You are already in a household"})
    response = api.post("/households", json={"name": "Second"})
    assert (response.status_code, response.json()["detail"]) == (409, "You are already in a household")


def test_only_the_owner_renames(api: TestClient, fake_db: FakeSupabase) -> None:
    as_member = [{**MEMBERS[0], "role": "member"}, {**MEMBERS[1], "role": "owner"}]
    reply_household(fake_db, as_member)
    assert api.patch("/households/me", json={"name": "Nest"}).status_code == 403
    assert all(r.method == "GET" or "rpc" in r.url.path for r in fake_db.requests)


def test_owner_renames(api: TestClient, fake_db: FakeSupabase) -> None:
    reply_household(fake_db)
    fake_db.reply(200, [{"id": HOME}])
    fake_db.reply(200, [{"id": HOME, "name": "Nest"}])
    fake_db.reply(200, MEMBERS)
    fake_db.reply(200, INVITES)
    assert api.patch("/households/me", json={"name": "Nest"}).json()["name"] == "Nest"
    rename = fake_db.requests[3]
    assert (rename.method, json.loads(rename.content)) == ("PATCH", {"name": "Nest"})


def test_set_my_colour_updates_only_my_membership(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"user_id": ME}])
    reply_household(fake_db)
    assert api.patch("/households/me/color", json={"color": "#9b87f5"}).status_code == 200
    update = fake_db.requests[0]
    assert (update.url.params["user_id"], json.loads(update.content)) == (f"eq.{ME}", {"color": "#9b87f5"})
    assert api.patch("/households/me/color", json={"color": "purple"}).status_code == 422


def test_set_colour_outside_a_household_is_404(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [])
    assert api.patch("/households/me/color", json={"color": "#9b87f5"}).status_code == 404


def test_invite_needs_a_household(api: TestClient, fake_db: FakeSupabase) -> None:
    for _ in range(3):
        fake_db.reply(200, [])
    assert api.post("/households/me/invites").status_code == 404


def test_create_invite(api: TestClient, fake_db: FakeSupabase) -> None:
    reply_household(fake_db)
    fake_db.reply(201, INVITES)
    response = api.post("/households/me/invites")
    assert (response.status_code, response.json()["code"]) == (201, CODE)
    assert json.loads(fake_db.last.content) == {"household_id": HOME}


def test_revoke_invite(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [{"code": CODE}])
    assert api.delete(f"/households/me/invites/{CODE}").status_code == 204
    fake_db.reply(200, [])
    assert api.delete(f"/households/me/invites/{CODE}").status_code == 404


def test_preview_invite(api: TestClient, fake_db: FakeSupabase) -> None:
    preview = {"household_id": HOME, "household_name": "Home", "invited_by": "Franek", "member_count": 1,
               "expires_at": "2026-11-10T10:00:00+00:00"}
    fake_db.reply(200, [preview])
    assert api.get(f"/households/invites/{CODE}").json()["household_name"] == "Home"
    fake_db.reply(200, [])
    assert api.get(f"/households/invites/{CODE}").status_code == 404


@pytest.mark.parametrize("code", ["short", "has spaces in it", "bad/chars/here!"])
def test_malformed_codes_never_reach_the_database(api: TestClient, fake_db: FakeSupabase, code: str) -> None:
    assert api.post("/households/join", json={"code": code}).status_code == 422
    assert fake_db.requests == []


def test_join_returns_the_household(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, HOME)
    reply_household(fake_db)
    assert api.post("/households/join", json={"code": CODE}).json()["id"] == HOME
    assert json.loads(fake_db.requests[0].content) == {"p_code": CODE}


def test_join_with_a_used_code(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(400, {"code": "HH404", "message": "This invite link is invalid, used or expired"})
    assert api.post("/households/join", json={"code": CODE}).status_code == 404


def test_leave_and_remove(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(204)
    assert api.post("/households/me/leave").status_code == 204
    assert fake_db.last.url.path == "/rest/v1/rpc/leave_household"
    fake_db.reply(204)
    assert api.delete(f"/households/me/members/{PARTNER}").status_code == 204
    assert json.loads(fake_db.last.content) == {"p_user_id": PARTNER}
    fake_db.reply(400, {"code": "HH403", "message": "Only the household owner can remove members"})
    assert api.delete(f"/households/me/members/{PARTNER}").status_code == 403
