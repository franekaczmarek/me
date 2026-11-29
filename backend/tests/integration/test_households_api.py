"""Households against the real Supabase project, with two test accounts (RLS + database functions)."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from tests.integration.conftest import Supa


def leave(supa: Supa) -> None:
    supa.rest("POST", "rpc/leave_household", json={})  # 404-ish error when not in one: ignored


@pytest.fixture(autouse=True)
def no_households(supa: Supa, supa2: Supa) -> Iterator[None]:
    """Both accounts start and end outside any household."""
    leave(supa)
    leave(supa2)
    yield
    leave(supa)
    leave(supa2)


def household_with_partner(api: TestClient, api2: TestClient, name: str = "Test home") -> dict:
    assert api.post("/households", json={"name": name}).status_code == 201
    code = api.post("/households/me/invites").json()["code"]
    joined = api2.post("/households/join", json={"code": code})
    assert joined.status_code == 200, joined.text
    return joined.json()


def test_create_invite_and_join(api: TestClient, api2: TestClient, supa: Supa, supa2: Supa) -> None:
    assert api.get("/households/me").json() is None
    created = api.post("/households", json={"name": "Test home"}).json()
    assert (created["name"], created["my_role"], [m["is_me"] for m in created["members"]]) == ("Test home", "owner", [True])

    # Outsiders see nothing of it, not even through the database directly.
    assert api2.get("/households/me").json() is None
    assert supa2.rest("GET", "households", params={"select": "id"}).json() == []
    assert supa2.rest("GET", "household_members", params={"select": "user_id"}).json() == []

    invite = api.post("/households/me/invites").json()
    assert supa2.rest("GET", "household_invites", params={"select": "code"}).json() == []
    preview = api2.get(f"/households/invites/{invite['code']}").json()
    assert (preview["household_name"], preview["member_count"]) == ("Test home", 1)

    joined = api2.post("/households/join", json={"code": invite["code"]}).json()
    assert joined["id"] == created["id"]
    assert joined["my_role"] == "member"
    colors = {m["user_id"]: m["color"] for m in joined["members"]}
    assert colors == {supa.user_id: "#ff7a6b", supa2.user_id: "#56a8f5"}  # each member gets their own colour
    assert {m["email"] for m in api.get("/households/me").json()["members"]} >= {"e2e-partner@example.com"}

    # The invite is used up.
    assert api2.get(f"/households/invites/{invite['code']}").status_code == 404
    assert api.get("/households/me").json()["invites"] == []


def test_invites_are_single_use_and_revocable(api: TestClient, api2: TestClient) -> None:
    api.post("/households", json={"name": "Test home"})
    revoked = api.post("/households/me/invites").json()["code"]
    assert api.delete(f"/households/me/invites/{revoked}").status_code == 204
    assert api2.post("/households/join", json={"code": revoked}).status_code == 404
    assert api2.post("/households/join", json={"code": "doesNotExist123"}).status_code == 404

    code = api.post("/households/me/invites").json()["code"]
    assert api2.post("/households/join", json={"code": code}).status_code == 200
    again = api2.post("/households/join", json={"code": code})
    assert again.status_code == 404


def test_one_household_per_user(api: TestClient, api2: TestClient) -> None:
    household_with_partner(api, api2)
    assert api.post("/households", json={"name": "Another"}).status_code == 409
    assert api2.post("/households", json={"name": "Another"}).status_code == 409
    code = api.post("/households/me/invites").json()["code"]
    response = api2.post("/households/join", json={"code": code})
    assert (response.status_code, response.json()["detail"]) == (409, "You are already in this household")


def test_members_cannot_rename_or_remove_but_pick_their_colour(
    api: TestClient, api2: TestClient, supa: Supa, supa2: Supa
) -> None:
    joined = household_with_partner(api, api2)
    assert api2.patch("/households/me", json={"name": "Mine now"}).status_code == 403
    # Not through the database either.
    assert supa2.rest("PATCH", "households", params={"id": f"eq.{joined['id']}"}, json={"name": "Mine now"}).json() == []
    assert api2.delete(f"/households/me/members/{supa.user_id}").status_code == 403
    # Nobody can change someone else's colour or role.
    assert supa2.rest("PATCH", "household_members", params={"user_id": f"eq.{supa.user_id}"}, json={"color": "#000000"}).json() == []
    assert supa2.rest("PATCH", "household_members", params={"user_id": f"eq.{supa2.user_id}"}, json={"role": "owner"}).status_code in (401, 403)

    assert api2.patch("/households/me/color", json={"color": "#9b87f5"}).status_code == 200
    assert api.patch("/households/me", json={"name": "Our home"}).json()["name"] == "Our home"
    members = {m["user_id"]: m for m in api.get("/households/me").json()["members"]}
    assert (members[supa2.user_id]["color"], members[supa.user_id]["role"]) == ("#9b87f5", "owner")


def test_owner_removes_a_member(api: TestClient, api2: TestClient, supa: Supa, supa2: Supa) -> None:
    household_with_partner(api, api2)
    assert api.delete(f"/households/me/members/{supa.user_id}").status_code == 409  # leave instead
    assert api.delete(f"/households/me/members/{supa2.user_id}").status_code == 204
    assert api2.get("/households/me").json() is None
    assert [m["user_id"] for m in api.get("/households/me").json()["members"]] == [supa.user_id]


def test_owner_leaving_hands_over_and_the_last_one_out_deletes_it(
    api: TestClient, api2: TestClient, supa2: Supa
) -> None:
    joined = household_with_partner(api, api2)
    assert api.post("/households/me/leave").status_code == 204
    left_behind = api2.get("/households/me").json()
    assert (left_behind["my_role"], len(left_behind["members"])) == ("owner", 1)
    assert api2.post("/households/me/leave").status_code == 204
    assert api2.get("/households/me").json() is None
    assert supa2.rest("GET", "households", params={"id": f"eq.{joined['id']}", "select": "id"}).json() == []
    assert api2.post("/households/me/leave").status_code == 404


def test_outsiders_cannot_invite_into_a_household(api: TestClient, api2: TestClient, supa2: Supa) -> None:
    home = api.post("/households", json={"name": "Test home"}).json()
    response = supa2.rest("POST", "household_invites", json={"household_id": home["id"]})
    assert response.status_code in (401, 403)
    # The internal colour helper is not callable.
    assert supa2.rest("POST", "rpc/household_next_color", json={"hid": home["id"]}).status_code in (401, 403, 404)
