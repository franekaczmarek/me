"""Week plan API: the form → a laid-out week (preview, save), blocks of real days with the time left, and
changes of a block on one day or every week. A plan is private and separate from events and tasks."""

import json
from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator

from app.apps.tasks.calendar.absences import load_days_off
from app.apps.tasks.calendar.capacity import DayOff
from app.apps.tasks.calendar.events import EventSpan, busy_intervals
from app.apps.tasks.calendar.plan_days import (
    Block,
    Override,
    Plan,
    balance,
    day_blocks,
    plan_on,
    skipped_blocks,
    work_chain,
)
from app.apps.tasks.calendar.plan_layout import DAY, EVERY_DAY, Importance, Item, Kind, WeekSpec, Work, layout_week
from app.apps.tasks.calendar.router import MAX_RANGE_DAYS, load_occurrences
from app.core.supabase import Supabase, SupabaseDep, one_or_404, parallel

router = APIRouter(prefix="/calendar", tags=["calendar"])

PLANS = "calendar_plans"
BLOCKS = "calendar_plan_blocks"
OVERRIDES = "calendar_plan_overrides"
CHECKS = "calendar_plan_checks"
#: What the plan moved on its own (see `replanning.py`).
CHANGES = "calendar_plan_changes"
PLAN_COLUMNS = "id,name,starts_on,ends_on,form"

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Weekday = Annotated[int, Field(ge=1, le=7)]
Minute = Annotated[int, Field(ge=0, le=DAY)]


def _minutes(value: time) -> int:
    return value.hour * 60 + value.minute


class _WithDays(BaseModel):
    days: Annotated[list[Weekday], Field(min_length=1)] = list(EVERY_DAY)

    @field_validator("days")
    @classmethod
    def _sorted(cls, days: list[int]) -> list[int]:
        return sorted(set(days))


class WorkIn(_WithDays):
    start: time
    end: time
    prep_min: Annotated[int, Field(ge=0, le=240)] = 0
    #: One way.
    commute_min: Annotated[int, Field(ge=0, le=240)] = 0

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        if self.end <= self.start:
            raise ValueError("Work must end after it starts, on the same day")
        return self


class ItemIn(_WithDays):
    title: Title
    kind: Literal["meal", "study", "reading", "activity", "chores", "leisure", "other"]
    minutes: Annotated[int, Field(ge=5, le=960)]
    #: null = wherever it fits.
    start: time | None = None


class PlanForm(BaseModel):
    sleep_start: time
    sleep_end: time
    work: Annotated[list[WorkIn], Field(max_length=7)] = []
    items: Annotated[list[ItemIn], Field(max_length=50)] = []
    #: Break between things, in minutes.
    buffer_min: Annotated[int, Field(ge=0, le=60)] = 10

    @model_validator(mode="after")
    def _sleeps(self) -> Self:
        if self.sleep_start == self.sleep_end:
            raise ValueError("Sleep needs two different times")
        return self

    def spec(self) -> WeekSpec:
        return WeekSpec(
            sleep_start=_minutes(self.sleep_start),
            sleep_end=_minutes(self.sleep_end),
            work=tuple(
                Work(tuple(w.days), _minutes(w.start), _minutes(w.end), w.prep_min, w.commute_min) for w in self.work
            ),
            items=tuple(
                Item(i.title, i.kind, i.minutes, tuple(i.days), None if i.start is None else _minutes(i.start))
                for i in self.items
            ),
            buffer=self.buffer_min,
        )


class PlanIn(BaseModel):
    name: Title
    starts_on: date
    #: null = until further notice.
    ends_on: date | None = None
    form: PlanForm

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        if self.ends_on and self.ends_on < self.starts_on:
            raise ValueError("ends_on must not be before starts_on")
        return self


class PlanSave(PlanIn):
    #: The user agreed that the plan running then ends the day before this one starts.
    shorten_previous: bool = False


class PlanOut(PlanIn):
    id: UUID


class SlotOut(BaseModel):
    weekday: int
    key: str
    kind: Kind
    title: str
    start_min: int
    end_min: int
    fixed: bool


class ConflictOut(BaseModel):
    weekday: int
    title: str
    kind: Kind
    minutes: int
    reason: str


class BalanceOut(BaseModel):
    #: Planned minutes of each kind.
    minutes: dict[str, int]
    event_min: int
    break_min: int
    free_min: int
    #: Free time, [from, to] in minutes from midnight.
    gaps: list[tuple[int, int]]


class WeekdayBalance(BalanceOut):
    weekday: int


class Preview(BaseModel):
    blocks: list[SlotOut]
    conflicts: list[ConflictOut]
    days: list[WeekdayBalance]
    #: The plan that would end the day before this one starts.
    shortens: PlanOut | None
    #: A plan starting later that is in the way.
    blocked_by: PlanOut | None


class DayBlockOut(BaseModel):
    block_id: UUID | None
    override_id: UUID | None
    kind: Kind
    title: str
    start_min: int
    end_min: int
    importance: Importance
    done: bool
    #: An extra block that makes up for one of this day.
    source_day: date | None


class SkippedOut(BaseModel):
    block_id: UUID
    title: str


class PlanDay(BalanceOut):
    date: date
    plan_id: UUID
    blocks: list[DayBlockOut]
    #: Left out on this day only.
    skipped: list[SkippedOut]


class BlockTime(BaseModel):
    start_min: Minute
    end_min: Minute

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        if self.end_min <= self.start_min:
            raise ValueError("end_min must be after start_min")
        return self


class DayChange(BaseModel):
    #: null = leave the block out that day.
    time: BlockTime | None


# --- loading ------------------------------------------------------------------------


def to_plan(row: dict[str, Any]) -> Plan:
    return Plan(
        id=row["id"],
        starts_on=date.fromisoformat(row["starts_on"]),
        ends_on=date.fromisoformat(row["ends_on"]) if row["ends_on"] else None,
        blocks=tuple(
            Block(
                b["id"], b["weekday"], b["kind"], b["title"], b["start_min"], b["end_min"], b["fixed"],
                b.get("importance", "normal"), frozenset(date.fromisoformat(c["day"]) for c in b.get("checks") or []),
                b.get("key", ""),
            )
            for b in row["blocks"]
        ),
        overrides=tuple(
            Override(
                o["id"], date.fromisoformat(o["day"]), o["block_id"], o["start_min"], o["end_min"], o["kind"], o["title"],
                source_block_id=o.get("source_block_id"),
                source_day=date.fromisoformat(o["source_day"]) if o.get("source_day") else None,
                done=bool(o.get("checks")),
            )
            for o in row["overrides"]
        ),
    )


def load_plans(db: Supabase, start: date, end: date) -> list[Plan]:
    """Plans holding on any day of [start, end], with their blocks and the changed days of that range."""
    rows = db.rest(
        "GET",
        PLANS,
        params={
            "select": (
                f"id,starts_on,ends_on,blocks:{BLOCKS}(id,weekday,key,kind,title,start_min,end_min,fixed,importance,checks:{CHECKS}(day)),"
                f"overrides:{OVERRIDES}(id,day,block_id,start_min,end_min,kind,title,source_block_id,source_day,checks:{CHECKS}(id))"
            ),
            "starts_on": f"lte.{end}",
            "or": f"(ends_on.is.null,ends_on.gte.{start})",
            "overrides.and": f"(day.gte.{start},day.lte.{end})",
            "blocks.checks.and": f"(day.gte.{start},day.lte.{end})",
            "order": "starts_on.asc",
        },
    )
    return [to_plan(r) for r in rows]


def _all_plans(db: Supabase) -> list[PlanOut]:
    return [PlanOut(**r) for r in db.rest("GET", PLANS, params={"select": PLAN_COLUMNS, "order": "starts_on.asc"})]


def in_the_way(plan: PlanIn, others: list[PlanOut], plan_id: UUID | None) -> tuple[PlanOut | None, PlanOut | None]:
    """(an earlier plan still running when this one starts, a later one starting before this one ends)."""
    shortens = blocked = None
    for o in others:
        if o.id == plan_id:
            continue
        if o.starts_on < plan.starts_on:
            if o.ends_on is None or o.ends_on >= plan.starts_on:
                shortens = o
        elif blocked is None and (plan.ends_on is None or o.starts_on <= plan.ends_on):
            blocked = o
    return shortens, blocked


# --- plans --------------------------------------------------------------------------


@router.get("/plans", response_model=list[PlanOut])
def list_plans(db: SupabaseDep) -> list[PlanOut]:
    return _all_plans(db)


@router.post("/plans/preview", response_model=Preview)
def preview_plan(body: PlanIn, db: SupabaseDep, plan_id: UUID | None = None) -> Preview:
    """The week this form gives, what doesn't fit and the time left. Saves nothing."""
    week = layout_week(body.form.spec())
    template = Plan("", body.starts_on, None, tuple(Block(s.key, s.weekday, s.kind, s.title, s.start, s.end) for s in week.slots))
    monday = date(2024, 1, 1)
    days = []
    for weekday in EVERY_DAY:
        found = balance(day_blocks(monday + timedelta(days=weekday - 1), template, []), [])
        days.append(WeekdayBalance(weekday=weekday, **found.__dict__))
    shortens, blocked = in_the_way(body, _all_plans(db), plan_id)
    return Preview(
        blocks=[_slot(s) for s in week.slots],
        conflicts=[ConflictOut(**c.__dict__) for c in week.conflicts],
        days=days,
        shortens=shortens,
        blocked_by=blocked,
    )


def _slot(s: Any) -> SlotOut:
    return SlotOut(
        weekday=s.weekday, key=s.key, kind=s.kind, title=s.title, start_min=s.start, end_min=s.end, fixed=s.fixed
    )


def _save(db: Supabase, body: PlanSave, plan_id: UUID | None) -> PlanOut:
    shortens, blocked = in_the_way(body, _all_plans(db), plan_id)
    if blocked:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"“{blocked.name}” starts on {blocked.starts_on}: end this plan before that day, or delete that one",
        )
    if shortens and not body.shorten_previous:
        raise HTTPException(status.HTTP_409_CONFLICT, f"“{shortens.name}” is still running on {body.starts_on}")
    saved = db.rest(
        "POST",
        "rpc/calendar_save_plan",
        json={
            "p_id": str(plan_id) if plan_id else None,
            "p_name": body.name,
            "p_starts_on": body.starts_on.isoformat(),
            "p_ends_on": body.ends_on.isoformat() if body.ends_on else None,
            "p_form": body.form.model_dump(mode="json"),
            "p_blocks": [_slot(s).model_dump() for s in layout_week(body.form.spec()).slots],
        },
    )
    if not saved:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Plan not found")
    return PlanOut(id=saved, **body.model_dump(exclude={"shorten_previous"}))


@router.post("/plans", response_model=PlanOut, status_code=status.HTTP_201_CREATED)
def create_plan(body: PlanSave, db: SupabaseDep) -> PlanOut:
    return _save(db, body, None)


@router.put("/plans/{plan_id}", response_model=PlanOut)
def replace_plan(plan_id: UUID, body: PlanSave, db: SupabaseDep) -> PlanOut:
    """Lays the week out again from the form: blocks moved by hand every week go back to its times."""
    return _save(db, body, plan_id)


@router.delete("/plans/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_plan(plan_id: UUID, db: SupabaseDep) -> Response:
    """Deletes the plan with its days, and dismisses what it moved on its own: there is nothing left to undo."""
    blocks, changes = parallel(
        lambda: db.rest("GET", BLOCKS, params={"plan_id": f"eq.{plan_id}", "select": "id"}),
        lambda: db.rest("GET", CHANGES, params={"seen_at": "is.null", "undone_at": "is.null", "select": "id,ops"}),
    )
    one_or_404(db.rest("DELETE", PLANS, params={"id": f"eq.{plan_id}", "select": "id"}), "Plan")
    gone = {str(plan_id), *(b["id"] for b in blocks)}
    old = [c["id"] for c in changes if any(id_ in json.dumps(c["ops"]) for id_ in gone)]
    if old:
        seen = {"seen_at": datetime.now(UTC).isoformat()}
        db.rest("PATCH", CHANGES, params={"id": f"in.({','.join(old)})"}, json=seen, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- days ---------------------------------------------------------------------------


@router.get("/plan-days", response_model=list[PlanDay])
def list_plan_days(start: date, end: date, db: SupabaseDep) -> list[PlanDay]:
    """Blocks and time left of every day of [start, end] that has a plan."""
    if end < start or (end - start).days > MAX_RANGE_DAYS:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Give a range of 0–{MAX_RANGE_DAYS} days")
    plans, days_off, events = parallel(
        lambda: load_plans(db, start, end),
        lambda: load_days_off(db, start, end),
        lambda: load_occurrences(db, start, end),
    )
    return build_days(plans, days_off, [o.span() for o in events], start, end)


def build_days(plans: list[Plan], days_off: list[DayOff], spans: list[EventSpan], start: date, end: date) -> list[PlanDay]:
    out = []
    for n in range((end - start).days + 1):
        day = start + timedelta(days=n)
        if (plan := plan_on(day, plans)) is None:
            continue
        blocks = day_blocks(day, plan, days_off)
        out.append(
            PlanDay(
                date=day,
                plan_id=plan.id,
                blocks=[
                    DayBlockOut(
                        block_id=b.block_id, override_id=b.override_id, kind=b.kind, title=b.title,
                        start_min=b.start, end_min=b.end, importance=b.importance, done=b.done, source_day=b.source_day,
                    )
                    for b in blocks
                ],
                skipped=[SkippedOut(block_id=b.id, title=b.title) for b in skipped_blocks(day, plan)],
                **balance(blocks, busy_intervals(spans, day)).__dict__,
            )
        )
    return out


def _block(db: Supabase, block_id: UUID) -> dict[str, Any]:
    rows = db.rest("GET", BLOCKS, params={"id": f"eq.{block_id}", "select": "plan_id,weekday,kind"})
    return one_or_404(rows, "Block")


def _on_its_day(block: dict[str, Any], day: date) -> None:
    if block["weekday"] != day.isoweekday():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The block isn't on that day")


def _chain(db: Supabase, block_id: UUID, day: date, time: BlockTime, usual: bool) -> list[tuple[str, int, int]]:
    """Commuting and getting ready that move with a work block; `usual` = in the template, without this day's changes."""
    plan = plan_on(day, load_plans(db, day, day))
    if plan is None:
        return []
    blocks = [b for b in day_blocks(day, replace(plan, overrides=()) if usual else plan, []) if b.block_id]
    moved = next((b for b in blocks if b.block_id == str(block_id)), None)
    return [(b.block_id, low, high) for b, low, high in work_chain(blocks, moved, time.start_min, time.end_min)] if moved else []


@router.put("/plan-blocks/{block_id}", status_code=status.HTTP_204_NO_CONTENT)
def move_block(block_id: UUID, body: BlockTime, db: SupabaseDep, day: date | None = None) -> Response:
    """Another time every week (days changed on their own keep theirs). With `day`, a day of the plan on which the
    block is, the way to and from work moves along."""
    chain = _chain(db, block_id, day, body, usual=True) if day else []
    rows = db.rest("PATCH", BLOCKS, params={"id": f"eq.{block_id}", "select": "id"}, json=body.model_dump())
    one_or_404(rows, "Block")
    parallel(*[
        lambda b=b, low=low, high=high: db.rest(
            "PATCH", BLOCKS, params={"id": f"eq.{b}", "select": "id"}, json={"start_min": low, "end_min": high}
        )
        for b, low, high in chain
    ])
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/plan-blocks/{block_id}/days/{day}", status_code=status.HTTP_204_NO_CONTENT)
def change_block_on(block_id: UUID, day: date, body: DayChange, db: SupabaseDep) -> Response:
    """Another time on this day only, or left out. The way to and from work moves along with it."""
    block = _block(db, block_id)
    _on_its_day(block, day)
    times = body.time.model_dump() if body.time else {"start_min": None, "end_min": None}
    chain = _chain(db, block_id, day, body.time, usual=False) if body.time and block["kind"] == "work" else []
    rows = [(str(block_id), times["start_min"], times["end_min"]), *chain]
    db.rest(
        "POST",
        OVERRIDES,
        params={"on_conflict": "block_id,day"},
        json=[
            {"plan_id": block["plan_id"], "block_id": b, "day": day.isoformat(), "start_min": low, "end_min": high}
            for b, low, high in rows
        ],
        prefer="resolution=merge-duplicates,return=minimal",
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/plan-blocks/{block_id}/days/{day}", status_code=status.HTTP_204_NO_CONTENT)
def restore_block_on(block_id: UUID, day: date, db: SupabaseDep) -> Response:
    """Back to the usual time on this day; for work, with the way to and from it."""
    ids = [str(block_id)]
    if _block(db, block_id)["kind"] == "work" and (plan := plan_on(day, load_plans(db, day, day))):
        ids += [b.block_id for b in day_blocks(day, plan, []) if b.kind in ("prep", "commute") and b.block_id]
    db.rest("DELETE", OVERRIDES, params={"block_id": f"in.({','.join(ids)})", "day": f"eq.{day}"}, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


class ImportanceIn(BaseModel):
    importance: Importance


@router.put("/plan-blocks/{block_id}/importance", status_code=status.HTTP_204_NO_CONTENT)
def set_importance(block_id: UUID, body: ImportanceIn, db: SupabaseDep) -> Response:
    """Before the whole ranking (high) or after it (low); every week."""
    rows = db.rest("PATCH", BLOCKS, params={"id": f"eq.{block_id}", "select": "id"}, json=body.model_dump())
    one_or_404(rows, "Block")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- done ---------------------------------------------------------------------------


def _tick(db: Supabase, row: dict[str, str]) -> None:
    db.rest(
        "POST", CHECKS, params={"on_conflict": ",".join(row)}, json=row, prefer="resolution=ignore-duplicates,return=minimal"
    )


@router.put("/plan-blocks/{block_id}/days/{day}/done", status_code=status.HTTP_204_NO_CONTENT)
def check_block(block_id: UUID, day: date, db: SupabaseDep) -> Response:
    """Ticks a block off. If it was made up for on another day in the meantime, that one isn't needed."""
    _on_its_day(_block(db, block_id), day)
    _tick(db, {"block_id": str(block_id), "day": day.isoformat()})
    source = {"source_block_id": f"eq.{block_id}", "source_day": f"eq.{day}"}
    found = db.rest("GET", OVERRIDES, params={**source, "select": f"id,checks:{CHECKS}(id)"})
    for extra in found:
        if not extra["checks"]:
            db.rest("DELETE", OVERRIDES, params={"id": f"eq.{extra['id']}"}, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/plan-blocks/{block_id}/days/{day}/done", status_code=status.HTTP_204_NO_CONTENT)
def uncheck_block(block_id: UUID, day: date, db: SupabaseDep) -> Response:
    db.rest("DELETE", CHECKS, params={"block_id": f"eq.{block_id}", "day": f"eq.{day}"}, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- extra blocks of one day --------------------------------------------------------


@router.put("/plan-extras/{extra_id}", status_code=status.HTTP_204_NO_CONTENT)
def move_extra(extra_id: UUID, body: BlockTime, db: SupabaseDep) -> Response:
    params = {"id": f"eq.{extra_id}", "block_id": "is.null", "select": "id"}
    one_or_404(db.rest("PATCH", OVERRIDES, params=params, json=body.model_dump()), "Block")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/plan-extras/{extra_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_extra(extra_id: UUID, db: SupabaseDep) -> Response:
    params = {"id": f"eq.{extra_id}", "block_id": "is.null", "select": "id"}
    one_or_404(db.rest("DELETE", OVERRIDES, params=params), "Block")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/plan-extras/{extra_id}/done", status_code=status.HTTP_204_NO_CONTENT)
def check_extra(extra_id: UUID, db: SupabaseDep) -> Response:
    _tick(db, {"override_id": str(extra_id)})
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/plan-extras/{extra_id}/done", status_code=status.HTTP_204_NO_CONTENT)
def uncheck_extra(extra_id: UUID, db: SupabaseDep) -> Response:
    db.rest("DELETE", CHECKS, params={"override_id": f"eq.{extra_id}"}, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
