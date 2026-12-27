"""Hours for tasks: a proposal that fills the chores blocks of the week plan, and one that clears sick days.

Both only propose; the user applies what they want. Rules, not AI.
"""

from datetime import date, time, timedelta
from typing import Annotated, Any, Self
from uuid import UUID

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field, model_validator

from app.apps.tasks.calendar.absences import load_days_off
from app.apps.tasks.calendar.capacity import DayOff, WorkSchedule, day_off_on, day_time
from app.apps.tasks.calendar.events import busy_intervals
from app.apps.tasks.calendar.plan_days import Plan, day_blocks, plan_on, planned_day
from app.apps.tasks.calendar.plan_layout import Kind
from app.apps.tasks.calendar.plans import load_plans
from app.apps.tasks.calendar.router import load_occurrences, load_schedule
from app.apps.tasks.calendar.schemas import Occurrence
from app.apps.tasks.calendar.task_slots import Placed, Room, Unplaced, is_pinned, minus, minutes_of, schedule
from app.apps.tasks.todo.schemas import TASK_COLUMNS, Task, counts_for
from app.core.supabase import Supabase, SupabaseDep, parallel

router = APIRouter(prefix="/calendar", tags=["calendar"])

TASKS = "todo_tasks"
#: How far ahead tasks get hours, today included.
WINDOW_DAYS = 14
#: Break between tasks (5 when it's tight).
PAUSE = 10
MAX_SICK_DAYS = 60
#: What the user may want to let go of when sick; meals, reading and pleasure stay.
SICK_KINDS = ("study", "activity", "chores")


class Now(BaseModel):
    #: The user's local date and time.
    today: date
    now: time


class SickDays(Now):
    start: date
    end: date

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        if self.end < self.start or (self.end - self.start).days >= MAX_SICK_DAYS:
            raise ValueError(f"Give 1–{MAX_SICK_DAYS} days")
        return self


class TaskSlot(BaseModel):
    task_id: UUID
    title: str
    from_date: date | None
    to_date: date
    #: null = the day only (it has no week plan).
    to_time: time | None
    minutes: int
    #: The task has no estimate; `minutes` is the usual length.
    estimated: bool


class NoSlot(BaseModel):
    task_id: UUID
    title: str
    minutes: int
    reason: str


class SlotProposal(BaseModel):
    #: false = no week plan with days ahead, so there is nowhere to put tasks.
    has_plan: bool
    changes: list[TaskSlot]
    unplaced: list[NoSlot]


class SickBlock(BaseModel):
    block_id: UUID
    day: date
    kind: Kind
    title: str
    start_min: int
    end_min: int


class SickProposal(BaseModel):
    blocks: list[SickBlock]
    changes: list[TaskSlot]
    unplaced: list[NoSlot]


class SlotChange(BaseModel):
    task_id: UUID
    to_date: date
    to_time: time | None = None


class ApplySlots(BaseModel):
    today: date
    changes: Annotated[list[SlotChange], Field(max_length=200)]


class Applied(BaseModel):
    applied: int


# --- pure ---------------------------------------------------------------------------


def _minutes(value: time) -> int:
    return value.hour * 60 + value.minute


def _hour(minutes: int | None) -> time | None:
    return None if minutes is None else time(minutes // 60, minutes % 60)


def make_room(
    day: date,
    plans: list[Plan],
    days_off: list[DayOff],
    events: list[Occurrence],
    tasks: list[Task],
    schedule_: WorkSchedule,
    earliest: int = 0,
) -> Room:
    """Task time of `day`: the plan's chores blocks without events and tasks that have hours, from `earliest` on."""
    spans = [o.span() for o in events if o.start_date <= day <= o.end_date]
    planned = planned_day(day, plans, days_off)
    timed = [t for t in tasks if t.planned_date == day and t.planned_time]
    if planned is None:
        found = day_time(day, schedule_, days_off, spans)
        return Room(day, None, max(0, found.capacity_min - found.event_min))
    off = day_off_on(day, days_off)
    chores = () if off and off.kind == "sick" else planned.chores
    windows = minus(chores, [*busy_intervals(spans, day), (0, earliest)])
    return Room(day, windows, taken=[(s := _minutes(t.planned_time), s + minutes_of(t)) for t in timed])


def _wants_hour(task: Task, today: date, last: date) -> bool:
    """Has no hour yet (or missed it on a past day) and may get one."""
    if task.planned_date is None:
        return True
    if task.planned_date < today:
        return not is_pinned(task)
    return task.planned_date <= last and task.planned_time is None


def _slots(placed: list[Placed]) -> list[TaskSlot]:
    return [
        TaskSlot(
            task_id=p.task.id, title=p.task.title, from_date=p.task.planned_date, to_date=p.day, to_time=_hour(p.start),
            minutes=minutes_of(p.task), estimated=p.task.duration_min is None,
        )
        for p in placed
    ]


def _none(unplaced: list[Unplaced]) -> list[NoSlot]:
    return [NoSlot(task_id=u.task.id, title=u.task.title, minutes=minutes_of(u.task), reason=u.reason) for u in unplaced]


# --- loading ------------------------------------------------------------------------


def _load(db: Supabase, start: date, end: date) -> tuple[list[Task], WorkSchedule, list[DayOff], list[Occurrence], list[Plan]]:
    """Open tasks up to `end` that are the user's to do (not bill reminders), and what shapes days start–end."""
    rows, schedule_, days_off, events, plans = parallel(
        lambda: db.rest(
            "GET",
            TASKS,
            params={
                "select": TASK_COLUMNS,
                "status": "eq.open",
                # Reminders of other apps (bills) follow their own dates.
                "source_app": "is.null",
                "or": f"(planned_date.is.null,planned_date.lte.{end})",
            },
        ),
        lambda: load_schedule(db),
        lambda: load_days_off(db, start, end),
        lambda: load_occurrences(db, start, end),
        lambda: load_plans(db, start, end),
    )
    tasks = [t for t in (Task(**r) for r in rows) if counts_for(t, db.user_id)]
    return tasks, schedule_.to_capacity(), days_off, events, plans


# --- routes -------------------------------------------------------------------------


@router.post("/task-slots", response_model=SlotProposal)
def propose_slots(body: Now, db: SupabaseDep) -> SlotProposal:
    """Hours in the chores blocks for tasks that have none. Changes nothing."""
    last = body.today + timedelta(days=WINDOW_DAYS - 1)
    tasks, schedule_, days_off, events, plans = _load(db, body.today, last)
    days = [body.today + timedelta(days=n) for n in range(WINDOW_DAYS)]
    rooms = [
        make_room(d, plans, days_off, events, tasks, schedule_, _minutes(body.now) if d == body.today else 0)
        for d in days
        if plan_on(d, plans)
    ]
    if not rooms:
        return SlotProposal(has_plan=False, changes=[], unplaced=[])
    planned_days = {r.day for r in rooms}
    wanting = [
        t for t in tasks
        if _wants_hour(t, body.today, last)
        # A day before the plan starts keeps its tasks.
        and (t.planned_date is None or t.planned_date < body.today or t.planned_date in planned_days)
    ]
    placed, unplaced = schedule(wanting, rooms, body.today, PAUSE)
    return SlotProposal(has_plan=True, changes=_slots(placed), unplaced=_none(unplaced))


@router.post("/sick-days/proposal", response_model=SickProposal)
def propose_sick(body: SickDays, db: SupabaseDep) -> SickProposal:
    """What could give way on sick days: study, activities and chores, and tasks moved after them. Changes nothing."""
    start = max(body.start, body.today)
    if body.end < start:
        return SickProposal(blocks=[], changes=[], unplaced=[])
    last = body.end + timedelta(days=WINDOW_DAYS)
    tasks, schedule_, days_off, events, plans = _load(db, start, last)

    blocks = []
    for n in range((body.end - start).days + 1):
        day = start + timedelta(days=n)
        if plan := plan_on(day, plans):
            blocks += [
                SickBlock(block_id=b.block_id, day=day, kind=b.kind, title=b.title, start_min=b.start, end_min=b.end)
                for b in day_blocks(day, plan, days_off)
                if b.kind in SICK_KINDS and b.block_id
            ]

    ill = [t for t in tasks if t.planned_date and start <= t.planned_date <= body.end and not is_pinned(t)]
    rooms = []
    for n in range(1, WINDOW_DAYS + 1):
        day = body.end + timedelta(days=n)
        off = day_off_on(day, days_off)
        if off and off.kind == "sick":
            continue
        room = make_room(day, plans, days_off, events, tasks, schedule_)
        # Tasks already planned that day keep their time.
        waiting = [t for t in tasks if t.planned_date == day and (room.windows is None or not t.planned_time)]
        room.reserved = sum(minutes_of(t) for t in waiting)
        rooms.append(room)
    placed, unplaced = schedule(ill, rooms, body.today, PAUSE)
    return SickProposal(blocks=blocks, changes=_slots(placed), unplaced=_none(unplaced))


@router.post("/task-slots/apply", response_model=Applied)
def apply_slots(body: ApplySlots, db: SupabaseDep) -> Applied:
    """Gives the accepted tasks their day and hour."""
    if any(c.to_date < body.today for c in body.changes):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Tasks can't be planned in the past.")

    def save(change: SlotChange) -> Any:
        return db.rest(
            "PATCH",
            TASKS,
            # Still open, and never taken off a day it is tied to.
            params={
                "id": f"eq.{change.task_id}",
                "status": "eq.open",
                "or": f"(planned_date.eq.{change.to_date},and(fixed_day.eq.false,routine_id.is.null))",
                "select": "id",
            },
            json={
                "planned_date": change.to_date.isoformat(),
                "planned_time": change.to_time.isoformat() if change.to_time else None,
            },
        )

    saved = parallel(*[lambda c=c: save(c) for c in body.changes]) if body.changes else []
    return Applied(applied=sum(len(rows) for rows in saved))
