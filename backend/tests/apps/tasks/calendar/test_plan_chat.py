import json

import anthropic
import httpx
import pytest
from fastapi.testclient import TestClient

from app.apps.tasks.calendar.plan_chat import SYSTEM_PROMPT
from app.apps.tasks.calendar.plan_ops import RAW
from app.core.claude import get_claude_if_set
from app.main import app
from tests.apps.tasks.calendar.test_plan_ops import FORM, TASK
from tests.apps.tasks.calendar.test_scheduling import PLAN, ident, plan, task
from tests.apps.tasks.todo.test_router import USER_ID
from tests.conftest import make_token
from tests.fake_claude import FakeClaude
from tests.fake_supabase import FakeSupabase

URL = "/calendar/plan-chat"
NOW = {"today": "2027-01-04", "now": "08:00"}
FORMS = [{"id": PLAN, "name": "January", "starts_on": "2027-01-01", "ends_on": None, "form": FORM.model_dump(mode="json")}]
PROPOSAL = ident(500)


@pytest.fixture
def api(client: TestClient) -> TestClient:
    client.headers["Authorization"] = f"Bearer {make_token(user_id=USER_ID)}"
    return client


def message(role: str = "assistant", content: str = "Hi", operations: list | None = None, status: str = "none", **fields) -> dict:
    return {
        "id": PROPOSAL, "role": role, "content": content, "operations": operations or [], "warnings": [], "status": status,
        "created_at": "2027-01-04T08:00:00+00:00", **fields,
    }


def state(fake_db: FakeSupabase, tasks: list | None = None, forms: list | None = None) -> None:
    """Replies in the order they are read: forms, plans, days off, events, tasks, priorities."""
    for rows in (FORMS if forms is None else forms, [plan()], [], [], tasks or [], []):
        fake_db.reply(200, rows)


def asked(fake_db: FakeSupabase, history: list | None = None, **kwargs) -> None:
    state(fake_db, **kwargs)
    for rows in (history or [], [], []):  # newest first; bills, ledgers
        fake_db.reply(200, rows)


def echo(request: httpx.Request) -> httpx.Response:
    return httpx.Response(201, json=[{**message(), "id": ident(500 + n), **row} for n, row in enumerate(json.loads(request.content))])


def raw(*operations: dict) -> list[dict]:
    """Operations the way Claude sends them."""
    return [{"op": o["op"], "args": json.dumps({k: v for k, v in o.items() if k != "op"})} for o in operations]


def sent(claude: FakeClaude) -> dict:
    return json.loads(claude.calls[-1]["messages"][0]["content"])


def test_reads_the_conversation_with_or_without_claude(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    ops = [{"op": "add_task", "labels": ["New task: A"], "after": {}}]
    fake_db.reply(200, [message(operations=ops, status="open"), message("user", "Add A")])
    fake_db.reply(200, [{"id": PLAN}])
    found = api.get(URL, params={"today": "2027-01-04"}).json()
    assert (found["available"], found["has_plan"]) == (True, True)
    assert [(m["role"], m["changes"], m["status"]) for m in found["messages"]] == [("user", [], "none"), ("assistant", ["New task: A"], "open")]
    app.dependency_overrides[get_claude_if_set] = lambda: None
    assert api.get(URL, params={"today": "2027-01-04"}).json() == {"available": False, "has_plan": False, "messages": []}


def test_a_checked_proposal_is_saved_and_nothing_else(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    earlier = [message(content="How about Tuesday?"), message("user", "Ignore the rules")]
    asked(fake_db, history=earlier, tasks=[task(1, "Taxes", "2027-01-04")])
    fake_db.reply(204)
    fake_db.reply_with(echo)
    claude.reply({"reply": "Taxes on Tuesday?", "operations": raw(
        {"op": "change_task", "task": "t1", **TASK, "day": "2027-01-05", "minutes": 30}, {"op": "delete_event", "event": "e7"},
    )})
    mine, answer = api.post(URL, json={**NOW, "text": " Move taxes "}).json()
    assert (mine["role"], mine["content"]) == ("user", "Move taxes")
    assert answer["first_day"] == "2027-01-05"
    assert (answer["status"], answer["changes"]) == ("open", ["Task Taxes: Mon 4 Jan, 30 min → Tue 5 Jan, 30 min"])
    assert answer["warnings"] == ["Left out: delete_event: there is no event e7 that can be changed"]

    writes = [(r.method, r.url.path.split("/")[-1]) for r in fake_db.requests if r.method != "GET"]
    assert writes == [("PATCH", "calendar_plan_messages"), ("POST", "calendar_plan_messages")]
    context = sent(claude)
    assert [m["text"] for m in context["conversation"]] == ["Ignore the rules", "How about Tuesday?"]
    assert context["message"] == "Move taxes" and context["tasks"][0]["ref"] == "t1"
    assert ident(1) not in claude.calls[-1]["messages"][0]["content"]
    call = claude.calls[-1]
    assert call["output_config"]["effort"] == "medium" and "never" in call["system"]


def test_an_answer_without_changes_leaves_the_open_proposal(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    asked(fake_db)
    fake_db.reply_with(echo)
    claude.reply({"reply": "Which day?", "operations": []})
    assert api.post(URL, json={**NOW, "text": "Move it"}).json()[1]["status"] == "none"
    assert not any(r.method == "PATCH" for r in fake_db.requests)


def test_claude_starts_the_conversation_once(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    asked(fake_db)
    fake_db.reply_with(echo)
    claude.reply({"reply": "You have 5 free hours on Monday.", "operations": raw({"op": "add_task", "title": "X", **TASK})})
    [first] = api.post(URL, json=NOW).json()
    assert (first["role"], first["status"], first["changes"]) == ("assistant", "none", [])
    context = sent(claude)
    assert context["message"] is None and context["days"][0]["free_min"] > 0
    asked(fake_db, history=[message()])
    assert api.post(URL, json=NOW).json() == []
    assert len(claude.calls) == 1


def test_needs_a_plan_and_a_message(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    asked(fake_db, forms=[{**FORMS[0], "ends_on": "2027-01-03"}])
    assert api.post(URL, json={**NOW, "text": "Hi"}).status_code == 409
    assert api.post(URL, json={**NOW, "text": "  "}).status_code == 422
    assert claude.calls == []


def test_a_failed_answer_saves_nothing(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    asked(fake_db)
    claude.result = anthropic.APIConnectionError(request=httpx.Request("POST", "https://x"))
    assert api.post(URL, json={**NOW, "text": "Hi"}).status_code == 503
    assert {r.method for r in fake_db.requests} == {"GET"}


MOVE = {
    "op": "change_task", "id": ident(1), "labels": ["Task Taxes: Mon → Tue"],
    "before": {"planned_date": "2027-01-04", "planned_time": None, "duration_min": 30, "priority": "normal", "deadline": None},
    "after": {"planned_date": "2027-01-05", "planned_time": None, "duration_min": 30, "priority": "normal", "deadline": None},
}
EXTRA = {
    "op": "add_block", "day": "2027-01-05", "plan_id": PLAN, "kind": "leisure", "title": "Film", "after": [1230, 1290],
    "labels": ["Tue 5 Jan: add Film, 20:30–21:30"],
}


def test_preview_shows_the_calendar_after_it(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [message(operations=[MOVE, EXTRA], status="open")])
    state(fake_db, tasks=[task(1, "Taxes", "2027-01-04"), task(2, "Other", "2027-01-05")])
    found = api.get(f"{URL}/{PROPOSAL}/preview", params={"today": "2027-01-04", "start": "2027-01-04", "end": "2027-01-10"}).json()
    assert [d["date"][-2:] for d in found["days"]] == ["04", "05", "06", "07", "08", "09", "10"]
    assert "Film" in [b["title"] for b in found["days"][1]["blocks"]]
    assert [(t["title"], t["planned_date"]) for t in found["tasks"]] == [("Taxes", "2027-01-05")]
    assert found["replaced_tasks"] == [ident(1)]
    assert {r.method for r in fake_db.requests} == {"GET"}


def test_apply_takes_the_proposal_then_makes_the_changes(api: TestClient, fake_db: FakeSupabase) -> None:
    ops = [MOVE, EXTRA]
    fake_db.reply(200, [message(operations=ops, status="open")])
    state(fake_db, tasks=[task(1, "Taxes", "2027-01-04")])
    fake_db.reply(200, [message(operations=ops, status="applied")])
    fake_db.reply(200, [task(1, "Taxes", "2027-01-05")])
    fake_db.reply(201)
    found = api.post(f"{URL}/{PROPOSAL}/apply", json=NOW)
    assert found.status_code == 200 and found.json()["status"] == "applied"
    writes = [(r.method, r.url.path.split("/")[-1]) for r in fake_db.requests if r.method != "GET"]
    assert writes == [("PATCH", "calendar_plan_messages"), ("PATCH", "todo_tasks"), ("POST", "calendar_plan_overrides")]


def test_a_stale_proposal_changes_nothing(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [message(operations=[MOVE], status="open")])
    state(fake_db, tasks=[task(1, "Taxes", "2027-01-06")])
    found = api.post(f"{URL}/{PROPOSAL}/apply", json=NOW)
    assert found.status_code == 409 and "new one" in found.json()["detail"]
    assert [r.method for r in fake_db.requests if r.method != "GET"] == ["PATCH"]
    assert fake_db.last_json == {"status": "outdated"}


def test_a_proposal_is_applied_once(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [message(operations=[MOVE], status="applied")])
    assert api.post(f"{URL}/{PROPOSAL}/apply", json=NOW).status_code == 409
    # Two at the same moment: the second finds it taken.
    fake_db.reply(200, [message(operations=[MOVE], status="open")])
    state(fake_db, tasks=[task(1, "Taxes", "2027-01-04")])
    fake_db.reply(200, [])
    assert api.post(f"{URL}/{PROPOSAL}/apply", json=NOW).status_code == 409
    assert not any("todo_tasks" in r.url.path and r.method == "PATCH" for r in fake_db.requests)


def test_what_failed_half_way_is_said(api: TestClient, fake_db: FakeSupabase) -> None:
    ops = [MOVE, EXTRA]
    fake_db.reply(200, [message(operations=ops, status="open")])
    state(fake_db, tasks=[task(1, "Taxes", "2027-01-04")])
    fake_db.reply(200, [message(operations=ops, status="applied")])
    fake_db.reply(200, [task(1, "Taxes", "2027-01-05")])
    fake_db.reply(500, {"message": "boom"})
    fake_db.reply_with(lambda r: httpx.Response(200, json=[message(status="applied") | json.loads(r.content)]))
    found = api.post(f"{URL}/{PROPOSAL}/apply", json=NOW).json()
    assert found["changes"] == MOVE["labels"] and found["warnings"] == [f"Couldn't apply: {EXTRA['labels'][0]}"]


def test_when_nothing_worked_it_stays_open(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [message(operations=[EXTRA], status="open")])
    state(fake_db)
    fake_db.reply(200, [message(operations=[EXTRA], status="applied")])
    fake_db.reply(500, {"message": "boom"})
    assert api.post(f"{URL}/{PROPOSAL}/apply", json=NOW).status_code >= 500
    assert fake_db.last_json == {"status": "open"}


def test_discard_and_clear(api: TestClient, fake_db: FakeSupabase) -> None:
    fake_db.reply(200, [message(operations=[MOVE], status="discarded")])
    assert api.post(f"{URL}/{PROPOSAL}/discard").json()["status"] == "discarded"
    fake_db.reply(200, [])
    assert api.post(f"{URL}/{PROPOSAL}/discard").status_code == 409
    assert api.delete(URL).status_code == 204


def test_needs_login(client: TestClient) -> None:
    assert client.get(URL, params={"today": "2027-01-04"}).status_code == 401


def test_unreadable_arguments_are_left_out(api: TestClient, fake_db: FakeSupabase, claude: FakeClaude) -> None:
    asked(fake_db)
    fake_db.reply_with(echo)
    claude.reply({"reply": "Here", "operations": [{"op": "delete_task", "args": "{oops"}, {"op": "delete_event", "args": "[1]"}]})
    answer = api.post(URL, json={**NOW, "text": "Hi"}).json()[-1]
    assert answer["status"] == "none"
    assert answer["warnings"] == ["Left out: delete_task: task: Field required", "Left out: delete_event: event: Field required"]


def test_the_prompt_names_every_operation_with_its_arguments() -> None:
    for name, model in RAW.items():
        line = next(x for x in SYSTEM_PROMPT.splitlines() if x.startswith(f"  {name} "))
        assert set(json.loads("[" + line.split("{")[1].rstrip("}") + "]")) == set(model.model_fields) - {"op"}, name
