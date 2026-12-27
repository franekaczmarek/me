"""Operations proposed in the plan chat: resolving, refusing, describing, simulating, and spotting stale ones."""

import json
from datetime import date, time
from uuid import UUID

import pytest

from app.apps.tasks.calendar.capacity import DayOff
from app.apps.tasks.calendar.plan_chat import build_context
from app.apps.tasks.calendar.plan_days import Block, Plan, day_blocks, plan_on
from app.apps.tasks.calendar.plan_layout import layout_week
from app.apps.tasks.calendar.plan_ops import Checked, Refs, State, first_day, resolve, simulate, stale
from app.apps.tasks.calendar.plans import PlanForm, PlanOut
from app.apps.tasks.calendar.schemas import Event
from app.apps.tasks.todo.schemas import Task
from tests.apps.tasks.calendar.test_scheduling import PLAN, ident, task
from tests.apps.tasks.todo.test_router import USER_ID

MON, TUE = date(2027, 1, 4), date(2027, 1, 5)
FORM = PlanForm(
    sleep_start="23:00", sleep_end="07:00",
    work=[{"days": [1, 2, 3], "start": "09:00", "end": "17:00", "prep_min": 30, "commute_min": 30}],
    items=[
        {"title": "Lunch", "kind": "meal", "minutes": 30, "start": "13:00", "days": [4, 5, 6, 7]},
        {"title": "Study", "kind": "study", "minutes": 60, "days": [1], "start": "18:00"},
        {"title": "Tidy up", "kind": "chores", "minutes": 60, "days": [1, 2]},
    ],
)


def event(n: int, title: str, day: str = "2027-01-04", start: str | None = "20:30", end: str | None = "21:30", **fields) -> Event:
    return Event(id=ident(n), title=title, start_date=day, end_date=day, start_time=start, end_time=end, **{"user_id": USER_ID, **fields})


def state(**changes) -> State:
    slots = layout_week(FORM.spec()).slots
    blocks = tuple(Block(ident(100 + n), s.weekday, s.kind, s.title, s.start, s.end, s.fixed, key=s.key) for n, s in enumerate(slots))
    fields = {
        "user_id": USER_ID, "today": MON, "plans": [Plan(PLAN, date(2027, 1, 1), None, blocks)],
        "plan": PlanOut(id=PLAN, name="January", starts_on="2027-01-01", form=FORM), "days_off": [],
        "events": [event(300, "Dentist"), event(301, "Choir", recurrence="weekly"), event(302, "Family dinner", household_id=ident(60))],
        "tasks": [Task(**task(1, "Taxes", "2027-01-04", planned_time="19:00:00")), Task(**task(2, "Inbox", None)),
                  Task(**task(3, "Pinned", "2027-01-05", fixed_day=True)), Task(**task(4, "Shared", None, household_id=ident(60)))],
    }
    return State(**{**fields, **changes})


def refs(s: State) -> Refs:
    return build_context(s, [], [], "hi", time(8))[1]


def ask(*ops: dict, s: State | None = None) -> Checked:
    s = s or state()
    return resolve(list(ops), s, refs(s))


def block_ref(s: State, title: str, day: date = MON) -> str:
    wanted = next(b for b in day_blocks(day, plan_on(day, s.plans), s.days_off) if b.title == title)
    return next(ref for ref, found in refs(s).blocks.items() if found == (day, wanted.block_id or wanted.override_id))


def blocks(s: State, day: date = MON) -> dict[str, tuple[int, int]]:
    return {b.title: (b.start, b.end) for b in day_blocks(day, plan_on(day, s.plans), s.days_off)}


TASK = {"day": "", "time": "", "minutes": 0, "priority": "normal", "deadline": ""}


def test_weekly_changes_become_one_operation_with_the_indexes_claude_saw() -> None:
    found = ask(
        {"op": "remove_item", "index": 1},
        {"op": "set_item", "index": 2, "title": "Tidy up", "kind": "Chores", "minutes": 90, "days": [2, 1], "start": ""},
        {"op": "set_item", "index": -1, "title": "Reading", "kind": "reading", "minutes": 30, "days": [1, 2, 3, 4, 5, 6, 7], "start": "21:00"},
        {"op": "set_sleep", "start": "22:30", "end": "06:30"},
    )
    assert found.problems == []
    [week] = found.operations
    assert week["labels"] == [
        "Every week: remove Study", "Every week: change Tidy up to Tidy up, 90 min, Mon, Tue",
        "Every week: add Reading, 30 min, every day at 21:00", "Every week: sleep 22:30–06:30",
    ]
    assert [i["title"] for i in week["after"]["items"]] == ["Lunch", "Tidy up", "Reading"]
    after = blocks(simulate(state(), found.operations))
    assert "Study" not in after and after["Reading"] == (1260, 1290) and after["Tidy up"][1] - after["Tidy up"][0] == 90


def test_a_new_week_warns_about_what_does_not_fit_and_hand_made_times() -> None:
    s = state()
    moved = tuple(Block(**{**b.__dict__, "start": 1200, "end": 1260}) if b.title == "Tidy up" else b for b in s.plans[0].blocks)
    s.plans = [Plan(PLAN, date(2027, 1, 1), None, moved)]
    long = {"op": "set_item", "index": -1, "title": "Marathon", "kind": "activity", "minutes": 900, "days": [1], "start": ""}
    warnings = ask(long, s=s).warnings
    assert any(w.startswith("Marathon doesn't fit on Mon") for w in warnings)
    assert any("Tidy up" in w and "by hand" in w for w in warnings)


@pytest.mark.parametrize(
    ("op", "why"),
    [
        ({"op": "pay_bill", "id": "x"}, "isn't an operation"),
        ({"op": "remove_item", "index": 9}, "no item number 9"),
        ({"op": "set_work", "index": -1, "days": [4], "start": "17:00", "end": "09:00", "prep_min": 0, "commute_min": 0}, "must end after"),
        ({"op": "set_sleep", "start": "23:00", "end": "23:00"}, "two different times"),
        ({"op": "change_block", "block": "b999", "start": "", "end": ""}, "no block b999"),
        ({"op": "change_block", "block": "b1", "start": "10:00", "end": ""}, "both start and end"),
        ({"op": "add_block", "day": "2027-01-03", "kind": "study", "title": "X", "start": "10:00", "end": "11:00"}, "between today"),
        ({"op": "add_block", "day": "2027-01-05", "kind": "study", "title": "X", "start": "11:00", "end": "10:00"}, "after it starts"),
        ({"op": "add_block", "day": "2027-01-05", "kind": "work", "title": "X", "start": "10:00", "end": "11:00"}, "kind"),
        ({"op": "set_ranking", "ranking": ["study", "study"]}, "each of these once"),
        ({"op": "add_task", "title": "X", **TASK, "time": "10:00"}, "needs a day"),
        ({"op": "add_task", "title": "", **TASK}, "title"),
        ({"op": "change_task", "task": "t9", **TASK}, "no task t9"),
        ({"op": "change_task", "task": "t3", **TASK, "day": "2027-01-06", "minutes": 30}, "tied to its day"),
        ({"op": "delete_task", "task": "t4"}, "shared with the household"),
        ({"op": "delete_event", "event": "e2"}, "no event e2"),
        ({"op": "add_event", "title": "X", "day": "2027-01-06", "last_day": "2027-01-05", "start": "", "end": "", "repeats": "none"}, "end_date"),
        ({"op": "set_day_off", "first": "2027-01-04", "last": "2027-03-04", "kind": "sick"}, "1–31 days"),
        ({"op": "set_day_off", "first": "2027-01-04", "last": "2027-01-04", "kind": "normal"}, "like that already"),
    ],
)
def test_wrong_operations_are_left_out_with_the_reason(op: dict, why: str) -> None:
    good = {"op": "add_task", "title": "Good one", **TASK}
    found = ask(op, good)
    assert [o["op"] for o in found.operations] == ["add_task"]
    assert len(found.problems) == 1 and why in found.problems[0]


def test_only_own_private_one_off_events_get_a_name() -> None:
    s = state()
    context, names = build_context(s, [], [], "hi", time(8))
    monday = {e["title"]: e["ref"] for e in context["days"][0]["events"]}
    assert monday == {"Dentist": "e1", "Choir": "", "Family dinner": ""}
    assert names.events == {"e1": ident(300)}


def test_longer_work_takes_the_way_home_along() -> None:
    s = state()
    found = ask({"op": "change_block", "block": block_ref(s, "Work"), "start": "09:00", "end": "17:30"})
    assert found.operations[0]["labels"] == ["Mon 4 Jan: Work 09:00–17:00 → 09:00–17:30"]
    after = simulate(s, found.operations)
    home = [b for b in day_blocks(MON, after.plans[0], []) if b.kind == "commute"][-1]
    assert (home.start, home.end) == (1050, 1080)
    assert blocks(after, MON)["Work"] == (540, 1050) and blocks(after, date(2027, 1, 11))["Work"] == (540, 1020)


def test_a_block_left_out_and_an_extra_one() -> None:
    s = state()
    found = ask(
        {"op": "change_block", "block": block_ref(s, "Study"), "start": "", "end": ""},
        {"op": "add_block", "day": "2027-01-05", "kind": "study", "title": "Study", "start": "23:00", "end": "00:00"},
    )
    assert [o["labels"][0] for o in found.operations] == ["Mon 4 Jan: leave out Study", "Tue 5 Jan: add Study, 23:00–24:00"]
    # Sleep starts at 23:00: said, not hidden.
    assert any("overlaps" in w for w in found.warnings)
    after = simulate(s, found.operations)
    assert "Study" not in blocks(after) and blocks(after, TUE)["Study"] == (1380, 1440)
    # The state asked about stays as it was.
    assert "Study" in blocks(s)
    s.plans = after.plans
    gone = ask({"op": "change_block", "block": block_ref(s, "Study", TUE), "start": "", "end": ""}, s=s)
    assert gone.operations[0]["extra"] is True
    assert "Study" not in blocks(simulate(s, gone.operations), TUE)


def test_a_block_missing_from_the_new_week_cannot_be_moved() -> None:
    s = state()
    found = ask({"op": "remove_item", "index": 1}, {"op": "change_block", "block": block_ref(s, "Study"), "start": "10:00", "end": "11:00"})
    assert [o["op"] for o in found.operations] == ["week"] and "the new week doesn't have it" in found.problems[0]


def test_one_thing_is_changed_once() -> None:
    found = ask({"op": "delete_task", "task": "t1"}, {"op": "change_task", "task": "t1", **TASK})
    assert len(found.operations) == 1 and "changed twice" in found.problems[0]


def test_tasks_events_and_days_off_after_the_operations() -> None:
    s = state(days_off=[DayOff(date(2027, 1, 5), date(2027, 1, 8), "Trip")])
    found = ask(
        {"op": "change_task", "task": "t1", **TASK, "day": "2027-01-05", "time": "10:00", "minutes": 45, "priority": "high"},
        {"op": "delete_task", "task": "t2"},
        {"op": "add_task", "title": "Call mum", **TASK, "deadline": "2027-01-08"},
        {"op": "change_event", "event": "e1", "title": "Dentist", "day": "2027-01-05", "last_day": "2027-01-05", "start": "12:00", "end": "13:00"},
        {"op": "add_event", "title": "Gym", "day": "2027-01-06", "last_day": "2027-01-06", "start": "", "end": "", "repeats": "weekly"},
        {"op": "set_day_off", "first": "2027-01-06", "last": "2027-01-06", "kind": "sick"},
        s=s,
    )
    assert found.problems == []
    assert [x for o in found.operations for x in o["labels"]] == [
        "Task Taxes: Mon 4 Jan 19:00, 30 min → Tue 5 Jan 10:00, 45 min, high priority", "Delete task Inbox",
        "New task: Call mum (inbox, deadline Fri 8 Jan)", "Event Dentist: Mon 4 Jan, 20:30–21:30 → Tue 5 Jan, 12:00–13:00",
        "New event: Gym, Wed 6 Jan, all day, weekly", "Wed 6 Jan: Sick leave",
    ]
    json.dumps(found.operations)  # saved as JSON
    after = simulate(s, found.operations)
    assert {t.title: (t.planned_date, t.planned_time) for t in after.tasks if t.title in ("Taxes", "Inbox", "Call mum")} == {
        "Taxes": (TUE, time(10)), "Call mum": (None, None),
    }
    assert [(d.start.day, d.end.day, d.kind) for d in after.days_off] == [(5, 5, "day_off"), (7, 8, "day_off"), (6, 6, "sick")]
    assert "Work" not in blocks(after, TUE) and {"Gym", "Dentist"} <= {e.title for e in after.events}


def test_an_overdue_task_can_change_without_moving() -> None:
    s = state(tasks=[Task(**task(1, "Late", "2027-01-02"))])
    found = ask({"op": "change_task", "task": "t1", **TASK, "day": "2027-01-02", "minutes": 15}, s=s)
    assert found.problems == [] and found.operations[0]["after"]["planned_date"] == "2027-01-02"
    assert stale(found.operations, s) is False


def test_stale_when_what_it_touches_changed() -> None:
    s = state()
    ops = ask(
        {"op": "remove_item", "index": 0},
        {"op": "change_block", "block": block_ref(s, "Study"), "start": "19:30", "end": "20:20"},
        {"op": "add_block", "day": "2027-01-05", "kind": "leisure", "title": "Film", "start": "20:00", "end": "21:00"},
        {"op": "set_ranking", "ranking": ["study", "chores", "activity", "reading", "leisure"]},
        {"op": "change_task", "task": "t1", **TASK},
        {"op": "delete_event", "event": "e1"},
        {"op": "set_day_off", "first": "2027-01-06", "last": "2027-01-07", "kind": "unpaid"},
    ).operations
    assert len(ops) == 7
    ops = json.loads(json.dumps(ops))  # as they come back from the database
    assert stale(ops, state()) is False
    by_kind = {o["op"]: [o] for o in ops}

    assert stale(by_kind["week"], state(plan=s.plan.model_copy(update={"form": FORM.model_copy(update={"buffer_min": 5})})))
    assert stale(by_kind["change_block"], simulate(s, by_kind["change_block"]))
    assert stale(by_kind["add_block"], state(plans=[]))
    assert stale(by_kind["set_ranking"], simulate(s, by_kind["set_ranking"]))
    assert stale(by_kind["change_task"], state(tasks=[]))  # done or deleted since
    assert stale(by_kind["delete_event"], state(events=[event(300, "Dentist", start="10:00", end="11:00")]))
    assert stale(by_kind["set_day_off"], state(days_off=[DayOff(date(2027, 1, 6), date(2027, 1, 6))]))
    # Something else changing doesn't matter; a day that has passed does.
    assert stale(by_kind["change_task"], state(events=[])) is False
    assert stale(by_kind["change_block"], state(today=TUE))


def test_the_user_id_of_new_things_is_mine() -> None:
    found = ask({"op": "add_task", "title": "X", **TASK})
    assert simulate(state(), found.operations).tasks[-1].user_id == UUID(USER_ID)


def test_where_to_look_at_a_proposal() -> None:
    s = state(plan=PlanOut(id=PLAN, name="Later", starts_on="2027-01-11", form=FORM))
    assert first_day(ask({"op": "remove_item", "index": 0}, s=s).operations) == date(2027, 1, 11)
    ranking = {"op": "set_ranking", "ranking": ["study", "chores", "activity", "reading", "leisure"]}
    assert first_day(ask(ranking).operations) is None
    moved = ask(ranking, {"op": "change_task", "task": "t1", **TASK, "day": "2027-01-07"}, {"op": "add_task", "title": "X", **TASK, "day": "2027-01-09"})
    assert first_day(moved.operations) == date(2027, 1, 7)
