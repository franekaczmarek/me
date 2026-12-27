"""Daily things through the API against the real Supabase project."""

from fastapi.testclient import TestClient

from tests.integration.conftest import Supa

TODAY = {"today": "2026-03-04"}  # Wednesday
BEFORE = {"today": "2026-03-01"}


def items(api: TestClient) -> list[dict]:
    response = api.get("/todo/dailies", params=TODAY)
    assert response.status_code == 200, response.text
    return response.json()["items"]


def add(api: TestClient, **fields) -> dict:
    response = api.post("/todo/dailies", params=BEFORE, json={"title": "Water", **fields})
    assert response.status_code == 201, response.text
    return response.json()


def test_lifecycle(api: TestClient, supa: Supa) -> None:
    stats = api.get("/todo/stats", params=TODAY).json()
    daily = add(api)
    url = f"/todo/dailies/{daily['id']}"
    for day in ("2026-03-04", "2026-03-03", "2026-03-03"):  # ticking twice is fine
        assert api.put(f"{url}/checks/{day}", params=TODAY).status_code == 204
    [item] = items(api)
    assert (item["streak"], item["rate"]) == (2, 0.5)
    assert [d["status"] for d in item["week"]] == ["off", "off", "off", "open", "open", "done", "done"]

    for _ in range(2):
        assert api.delete(f"{url}/checks/2026-03-04", params=TODAY).status_code == 204
    assert items(api)[0]["week"][-1]["status"] == "open"

    assert api.patch(url, json={"title": "Pills", "weekdays": [2]}).status_code == 200
    [item] = items(api)
    assert (item["title"], item["streak"], item["rate"]) == ("Pills", 1, 1.0)

    # Tasks and their statistics never see them.
    assert api.get("/todo/stats", params=TODAY).json() == stats

    assert api.delete(url).status_code == 204
    assert items(api) == []
    assert supa.rest("GET", "todo_daily_checks", params={"daily_id": f"eq.{daily['id']}"}).json() == []


def test_private_to_their_owner(api: TestClient, api2: TestClient, supa: Supa, supa2: Supa) -> None:
    daily = add(api)
    url = f"/todo/dailies/{daily['id']}"
    assert api.put(f"{url}/checks/2026-03-04", params=TODAY).status_code == 204

    assert daily["id"] not in [i["id"] for i in items(api2)]
    assert api2.put(f"{url}/checks/2026-03-03", params=TODAY).status_code == 404
    assert api2.patch(url, json={"title": "x"}).status_code == 404
    assert api2.delete(url).status_code == 404
    # Also straight through the database API.
    assert supa2.rest("GET", "todo_daily_checks", params={"daily_id": f"eq.{daily['id']}"}).json() == []
    row = {"daily_id": daily["id"], "day": "2026-03-03"}
    assert not supa2.rest("POST", "todo_daily_checks", json=row).is_success


def test_database_rejects_bad_rows(supa: Supa) -> None:
    for fields in ({"title": " "}, {"title": "x", "weekdays": []}, {"title": "x", "weekdays": [8]}):
        assert supa.rest("POST", "todo_dailies", json=fields).json()["code"] == "23514", fields
