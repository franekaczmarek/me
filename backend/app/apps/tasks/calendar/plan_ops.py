"""Operations Claude may propose in the plan chat: a closed list, checked and simulated here before the user sees them.

Pure functions. `resolve` turns Claude's answer into operations with real ids, a description and the state they were
made for; `simulate` shows the calendar after them; `stale` tells whether something changed since.
"""

from collections.abc import Callable
from copy import deepcopy
from dataclasses import dataclass, field, replace
from datetime import date, time, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, Field, ValidationError

from app.apps.tasks.calendar.absences import kind_by_day
from app.apps.tasks.calendar.capacity import DayOff
from app.apps.tasks.calendar.events import Recurrence, busy_intervals
from app.apps.tasks.calendar.plan_days import Block, DayBlock, Override, Plan, day_blocks, plan_on, work_chain
from app.apps.tasks.calendar.plan_layout import layout_week
from app.apps.tasks.calendar.plans import ItemIn, PlanForm, PlanOut, Title, WorkIn
from app.apps.tasks.calendar.replan import DEFAULT_RANKING
from app.apps.tasks.calendar.router import expand
from app.apps.tasks.calendar.schemas import Event, EventIn
from app.apps.tasks.calendar.task_slots import is_pinned
from app.apps.tasks.todo.schemas import Priority, Task, TaskCreate

#: How far ahead single days can be changed.
MAX_AHEAD = 92
MAX_OFF_DAYS = 31
WEEKDAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
KIND_NAMES = {"chores": "Chores and tasks", "study": "Study", "activity": "Activities", "reading": "Reading", "leisure": "Pleasure"}
OFF_NAMES = {"day_off": "Day off", "sick": "Sick leave", "unpaid": "Unpaid leave", None: "Normal day"}

Weekday = Annotated[int, Field(ge=1, le=7)]
Minutes = Annotated[int, Field(ge=5, le=960)]


class Invalid(Exception):
    """Why an operation can't be proposed, in words for Claude and the user."""


# --- what Claude sends ----------------------------------------------------------------------


class SetItem(ItemIn):
    op: Literal["set_item"]
    index: int | None


class RemoveItem(BaseModel):
    op: Literal["remove_item"]
    index: int


class SetWork(WorkIn):
    op: Literal["set_work"]
    index: int | None


class RemoveWork(BaseModel):
    op: Literal["remove_work"]
    index: int


class SetSleep(BaseModel):
    op: Literal["set_sleep"]
    start: time
    end: time


class ChangeBlock(BaseModel):
    op: Literal["change_block"]
    block: str
    #: Both null = left out that day.
    start: time | None
    end: time | None


class AddBlock(BaseModel):
    op: Literal["add_block"]
    day: date
    kind: Literal["meal", "study", "reading", "activity", "chores", "leisure", "other"]
    title: Title
    start: time
    end: time


class SetRanking(BaseModel):
    op: Literal["set_ranking"]
    ranking: list[str]


class _TaskState(BaseModel):
    day: date | None
    time: time | None
    minutes: Annotated[int, Field(ge=1, le=1440)] | None
    priority: Priority
    deadline: date | None


class AddTask(_TaskState):
    op: Literal["add_task"]
    title: Title


class ChangeTask(_TaskState):
    op: Literal["change_task"]
    task: str


class DeleteTask(BaseModel):
    op: Literal["delete_task"]
    task: str


class _EventState(BaseModel):
    title: Title
    day: date
    last_day: date
    #: Both null = all day.
    start: time | None
    end: time | None


class AddEvent(_EventState):
    op: Literal["add_event"]
    repeats: Recurrence


class ChangeEvent(_EventState):
    op: Literal["change_event"]
    event: str


class DeleteEvent(BaseModel):
    op: Literal["delete_event"]
    event: str


class SetDayOff(BaseModel):
    op: Literal["set_day_off"]
    first: date
    last: date
    kind: Literal["day_off", "sick", "unpaid", "normal"]


RAW: dict[str, type[BaseModel]] = {
    m.model_fields["op"].annotation.__args__[0]: m
    for m in (
        SetItem, RemoveItem, SetWork, RemoveWork, SetSleep, ChangeBlock, AddBlock, SetRanking, AddTask, ChangeTask,
        DeleteTask, AddEvent, ChangeEvent, DeleteEvent, SetDayOff,
    )
}
WEEKLY = ("set_item", "remove_item", "set_work", "remove_work", "set_sleep")


# --- state ----------------------------------------------------------------------------------


@dataclass
class State:
    """Everything the chat can see and change, for a range of days."""

    user_id: str
    today: date
    plans: list[Plan]
    #: The plan the weekly changes go to.
    plan: PlanOut
    days_off: list[DayOff]
    events: list[Event]
    #: Open tasks that are the user's to do (no reminders of other apps).
    tasks: list[Task]
    ranking: list[str] = field(default_factory=lambda: list(DEFAULT_RANKING))


@dataclass
class Refs:
    """Short names of things in Claude's context → (id, …)."""

    #: "b3" → (day, block id or extra id)
    blocks: dict[str, tuple[date, str]] = field(default_factory=dict)
    tasks: dict[str, str] = field(default_factory=dict)
    events: dict[str, str] = field(default_factory=dict)


@dataclass
class Checked:
    operations: list[dict[str, Any]] = field(default_factory=list)
    #: Left out, with the reason.
    problems: list[str] = field(default_factory=list)
    #: Kept, but worth knowing.
    warnings: list[str] = field(default_factory=list)


def clock(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def to_minutes(value: time) -> int:
    return value.hour * 60 + value.minute


def _end(value: time) -> int:
    """Midnight as an end is the end of the day."""
    return to_minutes(value) or 1440


def short(day: date) -> str:
    return f"{WEEKDAYS[day.weekday()]} {day.day} {day:%b}"


def block_id(b: DayBlock) -> str:
    return b.block_id or b.override_id


def may_change(event: Event, user_id: str) -> bool:
    """Only the user's own private, one-off events: a change can't reach other people or a whole series."""
    return event.recurrence == "none" and event.household_id is None and str(event.user_id) == user_id


def _span(start: time | None, end: time | None) -> str:
    return "all day" if start is None else f"{start:%H:%M}–{end:%H:%M}"


def _dates(first: date, last: date) -> str:
    return short(first) if first == last else f"{short(first)} – {short(last)}"


def _weekdays(days: list[int]) -> str:
    return "every day" if len(days) == 7 else ", ".join(WEEKDAYS[d - 1] for d in days)


# --- resolving ------------------------------------------------------------------------------


def clean(item: dict[str, Any]) -> dict[str, Any]:
    """Forgives what is clear anyway: "", -1 and 0 for none (the context shows empty things so), capital letters."""
    out = {k: None if v == "" else v for k, v in item.items()}
    for name in ("op", "kind", "priority", "repeats"):
        if isinstance(out.get(name), str):
            out[name] = out[name].lower()
    if out.get("index") == -1:
        out["index"] = None
    if out.get("minutes") == 0:
        out["minutes"] = None
    return out


def resolve(raw: list[dict[str, Any]], state: State, refs: Refs) -> Checked:
    """Claude's operations with ids, descriptions and the state before. Invalid ones are left out with the reason."""
    out = Checked()
    weekly: list[BaseModel] = []
    used: set[str] = set()
    for item in map(clean, raw):
        name = str(item.get("op"))
        try:
            if name not in RAW:
                raise Invalid(f"{name} isn't an operation")
            try:
                op = RAW[name].model_validate(item)
            except ValidationError as exc:
                first = exc.errors()[0]
                where = ".".join(str(p) for p in first["loc"])
                raise Invalid(f"{where}: {first['msg']}" if where else first["msg"]) from exc
            if name in WEEKLY:
                weekly.append(op)
                continue
            found = _RESOLVERS[name](op, state, refs)
            # Two changes of one thing would each be made for the state before the other.
            target = f"{found['op']}:{found.get('id') or uuid4()}"
            target = target.replace("delete_", "change_")
            if target in used:
                raise Invalid("the same thing is changed twice")
            used.add(target)
            out.operations.append(found)
        except Invalid as exc:
            out.problems.append(f"{name}: {exc}")
    if weekly:
        try:
            out.operations.insert(0, _week(weekly, state, out.warnings))
        except Invalid as exc:
            out.problems.append(f"weekly plan: {exc}")
        else:
            # A block the new week doesn't have can't be changed on a single day.
            new_week = simulate(state, out.operations[:1])
            for op in [o for o in out.operations if o["op"] == "change_block"]:
                if _find_block(new_week, date.fromisoformat(op["day"]), op["id"]) is None:
                    out.operations.remove(op)
                    out.problems.append(f"change_block: {op['labels'][0]}: the new week doesn't have it")
    before = _overlaps(state)
    after = _overlaps(simulate(state, out.operations))
    out.warnings += [text for text in after if text not in before][:5]
    return out


def _week(ops: list[Any], state: State, warnings: list[str]) -> dict[str, Any]:
    """All changes of the weekly form as one operation. Indexes are those of the form Claude saw."""
    form = state.plan.form
    items: list[ItemIn | None] = list(form.items)
    work: list[WorkIn | None] = list(form.work)
    sleep = (form.sleep_start, form.sleep_end)
    labels = []

    def old(rows: list[Any], index: int, what: str) -> Any:
        if not 0 <= index < len(rows) or rows[index] is None:
            raise Invalid(f"there is no {what} number {index}")
        return rows[index]

    for op in ops:
        if isinstance(op, SetItem):
            item = ItemIn(**op.model_dump(exclude={"op", "index"}))
            text = f"{item.title}, {item.minutes} min, {_weekdays(item.days)}" + (f" at {item.start:%H:%M}" if item.start else "")
            if op.index is None:
                items.append(item)
                labels.append(f"Every week: add {text}")
            else:
                was = old(items, op.index, "item")
                items[op.index] = item
                labels.append(f"Every week: change {was.title} to {text}")
        elif isinstance(op, RemoveItem):
            labels.append(f"Every week: remove {old(items, op.index, 'item').title}")
            items[op.index] = None
        elif isinstance(op, SetWork):
            hours = WorkIn(**op.model_dump(exclude={"op", "index"}))
            if op.index is None:
                work.append(hours)
            else:
                old(work, op.index, "work")
                work[op.index] = hours
            extra = f" (getting ready {hours.prep_min} min, commute {hours.commute_min} min)" if hours.prep_min or hours.commute_min else ""
            labels.append(f"Every week: work {hours.start:%H:%M}–{hours.end:%H:%M}, {_weekdays(hours.days)}{extra}")
        elif isinstance(op, RemoveWork):
            was = old(work, op.index, "work")
            work[op.index] = None
            labels.append(f"Every week: no work on {_weekdays(was.days)}")
        else:
            sleep = (op.start, op.end)
            labels.append(f"Every week: sleep {op.start:%H:%M}–{op.end:%H:%M}")
    try:
        new = PlanForm(
            sleep_start=sleep[0], sleep_end=sleep[1], buffer_min=form.buffer_min,
            work=[w for w in work if w], items=[i for i in items if i],
        )
    except ValidationError as exc:
        raise Invalid(exc.errors()[0]["msg"]) from exc

    known = {(c.weekday, c.title, c.reason) for c in layout_week(form.spec()).conflicts}
    for c in layout_week(new.spec()).conflicts:
        if (c.weekday, c.title, c.reason) not in known:
            warnings.append(f"{c.title} doesn't fit on {WEEKDAYS[c.weekday - 1]}: {c.reason}")
    current = next((p for p in state.plans if p.id == str(state.plan.id)), None)
    usual = {(s.weekday, s.key): (s.start, s.end) for s in layout_week(form.spec()).slots}
    moved = sorted({b.title for b in current.blocks if usual.get((b.weekday, b.key), (b.start, b.end)) != (b.start, b.end)}) if current else []
    if moved:
        warnings.append(f"The week is laid out again, so times you changed by hand for every week go back: {', '.join(moved)}")
    return {
        "op": "week", "id": str(state.plan.id), "labels": labels, "from": max(state.today, state.plan.starts_on).isoformat(),
        "before": form.model_dump(mode="json"), "after": new.model_dump(mode="json"),
    }


def _day_ahead(day: date, state: State) -> None:
    if not state.today <= day <= state.today + timedelta(days=MAX_AHEAD):
        raise Invalid(f"{day} is not between today and {MAX_AHEAD} days from now")


def _find_block(state: State, day: date, id_: str) -> DayBlock | None:
    plan = plan_on(day, state.plans)
    return next((b for b in day_blocks(day, plan, state.days_off) if block_id(b) == id_), None) if plan else None


def _times(start: time, end: time) -> tuple[int, int]:
    low, high = to_minutes(start), _end(end)
    if high <= low:
        raise Invalid("it must end after it starts, on the same day")
    return low, high


def _change_block(op: ChangeBlock, state: State, refs: Refs) -> dict[str, Any]:
    if op.block not in refs.blocks:
        raise Invalid(f"there is no block {op.block}")
    if (op.start is None) != (op.end is None):
        raise Invalid("give both start and end, or neither")
    day, id_ = refs.blocks[op.block]
    b = _find_block(state, day, id_)
    if b is None:
        raise Invalid(f"there is no block {op.block}")
    if b.done:
        raise Invalid(f"{b.title} is already done")
    after = None if op.start is None else list(_times(op.start, op.end))
    if after == [b.start, b.end]:
        raise Invalid(f"{b.title} is already at that time")
    text = "leave out" if after is None else f"{clock(b.start)}–{clock(b.end)} → {clock(after[0])}–{clock(after[1])}"
    return {
        "op": "change_block", "id": id_, "day": day.isoformat(), "extra": b.block_id is None,
        "labels": [f"{short(day)}: {text} {b.title}" if after is None else f"{short(day)}: {b.title} {text}"],
        "before": [b.start, b.end], "after": after,
    }


def _add_block(op: AddBlock, state: State, refs: Refs) -> dict[str, Any]:
    _day_ahead(op.day, state)
    plan = plan_on(op.day, state.plans)
    if plan is None:
        raise Invalid(f"there is no week plan on {op.day}")
    start, end = _times(op.start, op.end)
    return {
        "op": "add_block", "day": op.day.isoformat(), "plan_id": plan.id, "kind": op.kind, "title": op.title,
        "labels": [f"{short(op.day)}: add {op.title}, {clock(start)}–{clock(end)}"], "after": [start, end],
    }


def _set_ranking(op: SetRanking, state: State, refs: Refs) -> dict[str, Any]:
    if sorted(op.ranking) != sorted(DEFAULT_RANKING):
        raise Invalid(f"rank each of these once: {', '.join(DEFAULT_RANKING)}")
    if op.ranking == state.ranking:
        raise Invalid("that is the ranking already")
    names = " > ".join(KIND_NAMES[k] for k in op.ranking)
    return {"op": "set_ranking", "id": "ranking", "labels": [f"Priorities: {names}"], "before": state.ranking, "after": op.ranking}


def _task_fields(op: _TaskState, state: State) -> dict[str, Any]:
    if op.day:
        _day_ahead(op.day, state)
    if op.time and not op.day:
        raise Invalid("a task with an hour needs a day")
    return {
        "planned_date": op.day and op.day.isoformat(), "planned_time": op.time and op.time.replace(second=0, tzinfo=None).isoformat(),
        "duration_min": op.minutes, "priority": op.priority, "deadline": op.deadline and op.deadline.isoformat(),
    }


def _task_text(f: dict[str, Any]) -> str:
    when = short(date.fromisoformat(f["planned_date"])) if f["planned_date"] else "inbox"
    parts = [when + (f" {f['planned_time'][:5]}" if f["planned_time"] else "")]
    if f["duration_min"]:
        parts.append(f"{f['duration_min']} min")
    if f["priority"] != "normal":
        parts.append(f"{f['priority']} priority")
    if f["deadline"]:
        parts.append(f"deadline {short(date.fromisoformat(f['deadline']))}")
    return ", ".join(parts)


def task_state(t: Task) -> dict[str, Any]:
    return {
        "planned_date": t.planned_date and t.planned_date.isoformat(), "planned_time": t.planned_time and t.planned_time.isoformat(),
        "duration_min": t.duration_min, "priority": t.priority, "deadline": t.deadline and t.deadline.isoformat(),
    }


def _add_task(op: AddTask, state: State, refs: Refs) -> dict[str, Any]:
    after = {"title": op.title, **_task_fields(op, state)}
    TaskCreate.model_validate(after)
    return {"op": "add_task", "labels": [f"New task: {op.title} ({_task_text(after)})"], "after": after}


def _task(ref: str, state: State, refs: Refs) -> Task:
    found = next((t for t in state.tasks if str(t.id) == refs.tasks.get(ref)), None)
    if found is None:
        raise Invalid(f"there is no task {ref}")
    return found


def _change_task(op: ChangeTask, state: State, refs: Refs) -> dict[str, Any]:
    t = _task(op.task, state, refs)
    # An overdue task may keep its past day while something else about it changes.
    before = task_state(t)
    if op.day and op.day == t.planned_date:
        after = {**_task_fields(op.model_copy(update={"day": state.today}), state), "planned_date": before["planned_date"]}
    else:
        after = _task_fields(op, state)
    if after["planned_date"] != before["planned_date"] and is_pinned(t):
        raise Invalid(f"{t.title} is tied to its day")
    if after == before:
        raise Invalid(f"{t.title} is like that already")
    return {
        "op": "change_task", "id": str(t.id), "labels": [f"Task {t.title}: {_task_text(before)} → {_task_text(after)}"],
        "before": before, "after": after,
    }


def _delete_task(op: DeleteTask, state: State, refs: Refs) -> dict[str, Any]:
    t = _task(op.task, state, refs)
    if t.household_id:
        raise Invalid(f"{t.title} is shared with the household")
    return {"op": "delete_task", "id": str(t.id), "labels": [f"Delete task {t.title}"], "before": task_state(t)}


def _event_fields(op: _EventState, state: State, repeats: str = "none") -> dict[str, Any]:
    _day_ahead(op.day, state)
    fields = {
        "title": op.title, "start_date": op.day, "end_date": op.last_day, "start_time": op.start, "end_time": op.end, "recurrence": repeats,
    }
    try:
        EventIn(**fields)
    except ValidationError as exc:
        raise Invalid(exc.errors()[0]["msg"]) from exc
    return {k: v.isoformat() if isinstance(v, (date, time)) else v for k, v in fields.items()}


def event_state(e: Event) -> dict[str, Any]:
    return {k: v for k, v in e.model_dump(mode="json").items() if k in ("title", "start_date", "end_date", "start_time", "end_time", "recurrence")}


def _add_event(op: AddEvent, state: State, refs: Refs) -> dict[str, Any]:
    text = f"New event: {op.title}, {_dates(op.day, op.last_day)}, {_span(op.start, op.end)}" + (f", {op.repeats}" if op.repeats != "none" else "")
    return {"op": "add_event", "labels": [text], "after": _event_fields(op, state, op.repeats)}


def _event(ref: str, state: State, refs: Refs) -> Event:
    found = next((e for e in state.events if str(e.id) == refs.events.get(ref)), None)
    if found is None or not may_change(found, state.user_id):
        raise Invalid(f"there is no event {ref} that can be changed")
    return found


def _change_event(op: ChangeEvent, state: State, refs: Refs) -> dict[str, Any]:
    e = _event(op.event, state, refs)
    before, after = event_state(e), _event_fields(op, state)
    if before == after:
        raise Invalid(f"{e.title} is like that already")
    old = f"{_dates(e.start_date, e.end_date)}, {_span(e.start_time, e.end_time)}"
    new = f"{_dates(op.day, op.last_day)}, {_span(op.start, op.end)}"
    renamed = f" (now “{op.title}”)" if op.title != e.title else ""
    return {
        "op": "change_event", "id": str(e.id), "labels": [f"Event {e.title}{renamed}: {old} → {new}"], "before": before, "after": after,
    }


def _delete_event(op: DeleteEvent, state: State, refs: Refs) -> dict[str, Any]:
    e = _event(op.event, state, refs)
    label = f"Delete event {e.title}, {_dates(e.start_date, e.end_date)}"
    return {"op": "delete_event", "id": str(e.id), "labels": [label], "before": event_state(e)}


def _off_kinds(state: State, first: date, last: date) -> dict[str, str]:
    return {d.isoformat(): k for d, k in sorted(kind_by_day(state.days_off, first, last).items())}


def _set_day_off(op: SetDayOff, state: State, refs: Refs) -> dict[str, Any]:
    _day_ahead(op.first, state)
    _day_ahead(op.last, state)
    if not 0 <= (op.last - op.first).days < MAX_OFF_DAYS:
        raise Invalid(f"give 1–{MAX_OFF_DAYS} days, the first one first")
    kind = None if op.kind == "normal" else op.kind
    before = _off_kinds(state, op.first, op.last)
    if set(before.values()) == ({kind} if kind else set()) and (not kind or len(before) == (op.last - op.first).days + 1):
        raise Invalid("those days are like that already")
    return {
        "op": "set_day_off", "id": f"{op.first}", "first": op.first.isoformat(), "last": op.last.isoformat(),
        "labels": [f"{_dates(op.first, op.last)}: {OFF_NAMES[kind]}"], "before": before, "after": kind,
    }


_RESOLVERS: dict[str, Callable[[Any, State, Refs], dict[str, Any]]] = {
    "change_block": _change_block, "add_block": _add_block, "set_ranking": _set_ranking, "add_task": _add_task,
    "change_task": _change_task, "delete_task": _delete_task, "add_event": _add_event, "change_event": _change_event,
    "delete_event": _delete_event, "set_day_off": _set_day_off,
}


def first_day(operations: list[dict[str, Any]]) -> date | None:
    """The earliest day the changes show on; None when they concern no day (e.g. the ranking)."""
    days = []
    for op in operations:
        states = [s for s in (op.get("before"), op.get("after")) if isinstance(s, dict) and op["op"].endswith(("_task", "_event"))]
        days += [op.get("from"), op.get("day"), op.get("first")]
        days += [s.get(k) for s in states[-1:] for k in ("planned_date", "start_date")]
    return min((date.fromisoformat(d) for d in days if d), default=None)


# --- before applying ------------------------------------------------------------------------


def stale(operations: list[dict[str, Any]], state: State) -> bool:
    """Whether something the operations change is no longer as it was when they were proposed."""
    tasks = {str(t.id): task_state(t) for t in state.tasks}
    events = {str(e.id): event_state(e) for e in state.events}
    for op in operations:
        kind, before = op["op"], op.get("before")
        if kind == "week":
            same = str(state.plan.id) == op["id"] and state.plan.form.model_dump(mode="json") == before
        elif kind == "change_block":
            b = _find_block(state, date.fromisoformat(op["day"]), op["id"])
            same = b is not None and not b.done and [b.start, b.end] == before
        elif kind == "add_block":
            plan = plan_on(date.fromisoformat(op["day"]), state.plans)
            same = plan is not None and plan.id == op["plan_id"]
        elif kind == "set_ranking":
            same = state.ranking == before
        elif kind in ("change_task", "delete_task"):
            same = tasks.get(op["id"]) == before
        elif kind in ("change_event", "delete_event"):
            same = events.get(op["id"]) == before
        elif kind == "set_day_off":
            same = _off_kinds(state, date.fromisoformat(op["first"]), date.fromisoformat(op["last"])) == before
        else:
            same = True
        days = [op.get("day"), op.get("first")]
        after = op.get("after")
        if kind in ("add_task", "change_task", "add_event", "change_event"):
            old = before or {}
            days += [after[k] for k in ("planned_date", "start_date") if after.get(k) and after[k] != old.get(k)]
        if not same or any(d and date.fromisoformat(d) < state.today for d in days):
            return True
    return False


# --- the calendar after them ----------------------------------------------------------------


def simulate(state: State, operations: list[dict[str, Any]]) -> State:
    """The state once the operations are applied (new things get made-up ids)."""
    s = replace(
        state, plans=list(state.plans), days_off=list(state.days_off), events=list(state.events), tasks=list(state.tasks),
        ranking=list(state.ranking), plan=deepcopy(state.plan),
    )
    for op in operations:
        _SIMULATORS[op["op"]](s, op)
    return s


def _swap_plan(s: State, plan: Plan) -> None:
    s.plans = [plan if p.id == plan.id else p for p in s.plans]


def _sim_week(s: State, op: dict[str, Any]) -> None:
    form = PlanForm(**op["after"])
    s.plan = s.plan.model_copy(update={"form": form})
    for plan in s.plans:
        if plan.id == op["id"]:
            old = {(b.weekday, b.key): b for b in plan.blocks}
            blocks = tuple(
                replace(b, start=x.start, end=x.end, title=x.title, kind=x.kind) if (b := old.get((x.weekday, x.key)))
                else Block(str(uuid4()), x.weekday, x.kind, x.title, x.start, x.end, x.fixed, key=x.key)
                for x in layout_week(form.spec()).slots
            )
            ids = {b.id for b in blocks}
            kept = tuple(o for o in plan.overrides if o.block_id is None or o.block_id in ids)
            _swap_plan(s, replace(plan, blocks=blocks, overrides=kept))


def _sim_change_block(s: State, op: dict[str, Any]) -> None:
    day = date.fromisoformat(op["day"])
    plan, b = plan_on(day, s.plans), _find_block(s, day, op["id"])
    if plan is None or b is None:
        return
    after = op["after"]
    if op["extra"]:
        rest = [o for o in plan.overrides if o.id != op["id"]]
        changed = [replace(o, start=after[0], end=after[1]) for o in plan.overrides if o.id == op["id"] and after]
        return _swap_plan(s, replace(plan, overrides=(*rest, *changed)))
    blocks = [x for x in day_blocks(day, plan, []) if x.block_id]
    moved = next(x for x in blocks if x.block_id == op["id"])
    chain = work_chain(blocks, moved, *after) if after else []
    new = [Override(str(uuid4()), day, op["id"], *(after or (None, None)))]
    new += [Override(str(uuid4()), day, x.block_id, low, high) for x, low, high in chain]
    ids = {o.block_id for o in new}
    _swap_plan(s, replace(plan, overrides=(*(o for o in plan.overrides if o.day != day or o.block_id not in ids), *new)))


def _sim_add_block(s: State, op: dict[str, Any]) -> None:
    day = date.fromisoformat(op["day"])
    if plan := plan_on(day, s.plans):
        extra = Override(str(uuid4()), day, None, *op["after"], op["kind"], op["title"])
        _swap_plan(s, replace(plan, overrides=(*plan.overrides, extra)))


def _sim_ranking(s: State, op: dict[str, Any]) -> None:
    s.ranking = op["after"]


def _sim_add_task(s: State, op: dict[str, Any]) -> None:
    f = op["after"]
    s.tasks.append(
        Task(
            id=uuid4(), notes="", fixed_day=False, status="open", completed_at=None, first_planned_date=f["planned_date"],
            postponed_count=0, routine_id=None, occurrence_date=None, position=0, created_at="2000-01-01T00:00:00Z",
            user_id=UUID(s.user_id), **f,
        )
    )


def _sim_change_task(s: State, op: dict[str, Any]) -> None:
    s.tasks = [Task(**{**t.model_dump(), **op["after"]}) if str(t.id) == op["id"] else t for t in s.tasks]


def _sim_delete_task(s: State, op: dict[str, Any]) -> None:
    s.tasks = [t for t in s.tasks if str(t.id) != op["id"]]


def _sim_add_event(s: State, op: dict[str, Any]) -> None:
    s.events.append(Event(id=uuid4(), user_id=UUID(s.user_id), **op["after"]))


def _sim_change_event(s: State, op: dict[str, Any]) -> None:
    s.events = [Event(**{**e.model_dump(), **op["after"]}) if str(e.id) == op["id"] else e for e in s.events]


def _sim_delete_event(s: State, op: dict[str, Any]) -> None:
    s.events = [e for e in s.events if str(e.id) != op["id"]]


def _sim_day_off(s: State, op: dict[str, Any]) -> None:
    first, last = date.fromisoformat(op["first"]), date.fromisoformat(op["last"])
    one = timedelta(days=1)
    kept = []
    for off in s.days_off:
        parts = [(off.start, min(off.end, first - one)), (max(off.start, last + one), off.end)]
        kept += [replace(off, start=a, end=b) for a, b in parts if a <= b]
    s.days_off = kept + ([DayOff(first, last, kind=op["after"])] if op["after"] else [])


_SIMULATORS: dict[str, Callable[[State, dict[str, Any]], None]] = {
    "week": _sim_week, "change_block": _sim_change_block, "add_block": _sim_add_block, "set_ranking": _sim_ranking,
    "add_task": _sim_add_task, "change_task": _sim_change_task, "delete_task": _sim_delete_task, "add_event": _sim_add_event,
    "change_event": _sim_change_event, "delete_event": _sim_delete_event, "set_day_off": _sim_day_off,
}


def _overlaps(s: State) -> list[str]:
    """Blocks and events of the next two weeks that take the same time."""
    out = []
    last = s.today + timedelta(days=13)
    spans = [(o.title, o.span()) for o in expand(s.events, s.today, last)]
    for n in range(14):
        day = s.today + timedelta(days=n)
        plan = plan_on(day, s.plans)
        if plan is None:
            continue
        busy = [(b.start, b.end, b.title) for b in day_blocks(day, plan, s.days_off)]
        busy += [(a, b, title) for title, span in spans for a, b in busy_intervals([span], day)]
        busy.sort()
        for i, (start, end, title) in enumerate(busy):
            for low, high, other in busy[i + 1:]:
                if low < end and start < high:
                    out.append(f"{short(day)}: {title} ({clock(start)}–{clock(end)}) overlaps {other} ({clock(low)}–{clock(high)})")
    return out
