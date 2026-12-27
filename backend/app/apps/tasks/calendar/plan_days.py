"""The week plan on real days: the template, changes of single days and absences together, and the time left.

Pure functions.
"""

from dataclasses import dataclass, field
from datetime import date

from app.apps.tasks.calendar.capacity import DayOff, PlannedDay, day_off_on
from app.apps.tasks.calendar.plan_layout import DAY, WORK_KINDS, Importance, Kind, free_gaps

#: Shorter gaps are breaks, not free time.
MIN_FREE = 15


@dataclass(frozen=True)
class Block:
    id: str
    weekday: int
    kind: Kind
    title: str
    start: int
    end: int
    fixed: bool = True
    importance: Importance = "normal"
    #: Days it was ticked off on.
    done_on: frozenset[date] = frozenset()
    #: Names it within its weekday, whatever its times (see `plan_layout`).
    key: str = ""


@dataclass(frozen=True)
class Override:
    """`block_id` moved to start–end that day, or left out (no times); an extra block without `block_id`."""

    id: str
    day: date
    block_id: str | None = None
    start: int | None = None
    end: int | None = None
    kind: Kind | None = None
    title: str | None = None
    #: An extra block standing in for this template block of `source_day`.
    source_block_id: str | None = None
    source_day: date | None = None
    done: bool = False


@dataclass(frozen=True)
class Plan:
    id: str
    starts_on: date
    ends_on: date | None
    blocks: tuple[Block, ...] = ()
    overrides: tuple[Override, ...] = ()


@dataclass(frozen=True)
class DayBlock:
    #: The template's block; None for an extra one of this day.
    block_id: str | None
    override_id: str | None
    kind: Kind
    title: str
    start: int
    end: int
    importance: Importance = "normal"
    done: bool = False
    source_block_id: str | None = None
    source_day: date | None = None


@dataclass(frozen=True)
class Balance:
    #: Planned minutes of each kind.
    minutes: dict[str, int] = field(default_factory=dict)
    #: Events outside the blocks.
    event_min: int = 0
    break_min: int = 0
    free_min: int = 0
    #: Free time of at least MIN_FREE minutes, from–to.
    gaps: tuple[tuple[int, int], ...] = ()


def plan_on(day: date, plans: list[Plan]) -> Plan | None:
    return next((p for p in plans if p.starts_on <= day and (p.ends_on is None or day <= p.ends_on)), None)


def day_blocks(day: date, plan: Plan, days_off: list[DayOff]) -> list[DayBlock]:
    """The blocks of one day, in order; work, getting ready and commuting disappear on a day off."""
    changes = {o.block_id: o for o in plan.overrides if o.day == day and o.block_id}
    found = []
    for b in plan.blocks:
        if b.weekday != day.isoweekday():
            continue
        change = changes.get(b.id)
        if change and change.start is None:
            continue
        start, end = (change.start, change.end) if change else (b.start, b.end)
        found.append(DayBlock(b.id, change.id if change else None, b.kind, b.title, start, end, b.importance, day in b.done_on))
    found += [
        DayBlock(
            None, o.id, o.kind, o.title, o.start, o.end,
            importance=next((b.importance for b in plan.blocks if b.id == o.source_block_id), "normal"),
            done=o.done, source_block_id=o.source_block_id, source_day=o.source_day,
        )
        for o in plan.overrides
        if o.day == day and o.block_id is None
    ]
    if day_off_on(day, days_off):
        found = [b for b in found if b.kind not in WORK_KINDS]
    return sorted(found, key=lambda b: (b.start, b.end))


def skipped_blocks(day: date, plan: Plan) -> list[Block]:
    """Blocks the user left out on this day only."""
    out = {o.block_id for o in plan.overrides if o.day == day and o.block_id and o.start is None}
    return [b for b in plan.blocks if b.id in out]


def balance(blocks: list[DayBlock], events: list[tuple[int, int]]) -> Balance:
    """Where the 24 hours go. Without overlapping blocks the parts add up to the whole day."""
    minutes: dict[str, int] = {}
    for b in blocks:
        minutes[b.kind] = minutes.get(b.kind, 0) + b.end - b.start
    planned = [(b.start, b.end) for b in blocks]
    left = sum(end - start for start, end in free_gaps(planned))
    gaps = free_gaps(planned + events)
    free = tuple(g for g in gaps if g[1] - g[0] >= MIN_FREE)
    free_min = sum(end - start for start, end in free)
    unused = sum(end - start for start, end in gaps)
    return Balance(minutes, left - unused, unused - free_min, free_min, free)


def work_chain(blocks: list[DayBlock], moved: DayBlock, start: int, end: int) -> list[tuple[DayBlock, int, int]]:
    """What moves along when a work block gets new times: getting ready and commuting that touch it.

    The way home follows the end of work, the way there and getting ready follow its start.
    """
    if moved.kind != "work":
        return []
    around = [b for b in blocks if b.kind in WORK_KINDS and b is not moved]
    out = []
    edge, shift = moved.end, end - moved.end
    while shift and (after := next((b for b in around if b.start == edge), None)):
        out.append((after, after.start + shift, after.end + shift))
        edge = after.end
    edge, shift = moved.start, start - moved.start
    while shift and (before := next((b for b in around if b.end == edge), None)):
        out.append((before, before.start + shift, before.end + shift))
        edge = before.start
    return [(b, low, high) for b, low, high in out if low >= 0 and high <= DAY]


def planned_day(day: date, plans: list[Plan], days_off: list[DayOff]) -> PlannedDay | None:
    """What the task lists need to know about a planned day; None without a plan."""
    plan = plan_on(day, plans)
    if plan is None:
        return None
    blocks = day_blocks(day, plan, days_off)
    return PlannedDay(
        work_day=any(b.kind == "work" for b in blocks),
        chores=tuple((b.start, b.end) for b in blocks if b.kind == "chores"),
    )
