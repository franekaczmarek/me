"""Lays a week out from the plan form: fixed things first, then the rest wherever it fits. Pure functions.

What can't be placed comes back as a conflict; nothing is dropped silently.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from typing import Literal

DAY = 1440
Importance = Literal["low", "normal", "high"]
Kind = Literal["sleep", "work", "prep", "commute", "meal", "study", "reading", "activity", "chores", "leisure", "other"]

#: These go together with work: no breaks in between, and all gone on a day off.
WORK_KINDS = ("work", "prep", "commute")
#: Placed in the evening rather than as early as possible.
_LATE = ("reading", "leisure")
#: Who gets a place first.
_RANK = ("chores", "study", "activity", "other", "reading", "leisure")
#: The shortest break when the day is tight.
TIGHT_BREAK = 5
#: Flexible things start on round times.
STEP = 5

EVERY_DAY = (1, 2, 3, 4, 5, 6, 7)


@dataclass(frozen=True)
class Work:
    days: tuple[int, ...]
    start: int
    end: int
    prep: int = 0
    #: One way.
    commute: int = 0


@dataclass(frozen=True)
class Item:
    """A meal or an activity; `start` None = wherever it fits."""

    title: str
    kind: Kind
    minutes: int
    days: tuple[int, ...] = EVERY_DAY
    start: int | None = None


@dataclass(frozen=True)
class WeekSpec:
    sleep_start: int
    sleep_end: int
    work: tuple[Work, ...] = ()
    items: tuple[Item, ...] = ()
    #: Break between things.
    buffer: int = 10


@dataclass(frozen=True)
class Slot:
    weekday: int
    key: str
    kind: Kind
    title: str
    start: int
    end: int
    fixed: bool = True


@dataclass(frozen=True)
class Conflict:
    weekday: int
    title: str
    kind: Kind
    minutes: int
    reason: str


@dataclass
class Week:
    slots: list[Slot] = field(default_factory=list)
    conflicts: list[Conflict] = field(default_factory=list)


def merged(intervals: Iterable[tuple[int, int]]) -> list[tuple[int, int]]:
    """Overlapping and touching intervals joined, in order."""
    out: list[tuple[int, int]] = []
    for start, end in sorted(intervals):
        if out and start <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], end))
        elif end > start:
            out.append((start, end))
    return out


def free_gaps(intervals: Iterable[tuple[int, int]]) -> list[tuple[int, int]]:
    """What the intervals leave of a day."""
    gaps, at = [], 0
    for start, end in merged(intervals):
        if start > at:
            gaps.append((at, start))
        at = max(at, end)
    if at < DAY:
        gaps.append((at, DAY))
    return gaps


def _hhmm(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


class _Day:
    """One weekday being filled."""

    def __init__(self, weekday: int, week: Week) -> None:
        self.weekday = weekday
        self.week = week
        self.slots: list[Slot] = []
        self.keys: set[str] = set()

    def key(self, kind: str, title: str) -> str:
        base = f"{kind}:{' '.join(title.lower().split())}"
        key, n = base, 2
        while key in self.keys:
            key, n = f"{base}:{n}", n + 1
        self.keys.add(key)
        return key

    def put(self, kind: Kind, title: str, start: int, end: int, fixed: bool = True) -> None:
        self.slots.append(Slot(self.weekday, self.key(kind, title), kind, title, start, end, fixed))
        self.slots.sort(key=lambda s: s.start)

    def conflict(self, kind: Kind, title: str, minutes: int, reason: str) -> None:
        self.week.conflicts.append(Conflict(self.weekday, title, kind, minutes, reason))

    def put_fixed(self, kind: Kind, title: str, start: int, end: int) -> None:
        if start < 0 or end > DAY:
            return self.conflict(kind, title, end - start, "Goes past midnight")
        over = [s for s in self.slots if s.start < end and s.end > start]
        # A meal at work splits the working time in two.
        if kind == "meal" and len(over) == 1 and over[0].kind == "work" and over[0].start < start and end < over[0].end:
            work = over[0]
            self.slots.remove(work)
            self.slots.append(replace(work, end=start))
            self.put("work", work.title, end, work.end)
            over = []
        if over:
            other = over[0]
            return self.conflict(kind, title, end - start, f"Overlaps {other.title} ({_hhmm(other.start)}–{_hhmm(other.end)})")
        self.put(kind, title, start, end)

    def put_flexible(self, item: Item, buffer: int) -> None:
        late = item.kind in _LATE
        # The day starts when the user gets up; minutes between midnight and a late bedtime come last.
        wake = max((s.end for s in self.slots if s.kind == "sleep" and s.start < DAY // 2), default=0)
        after_work = max((s.end for s in self.slots if s.kind in WORK_KINDS), default=0)
        gaps = free_gaps((s.start, s.end) for s in self.slots)
        gaps.sort(key=lambda g: (g[0] < wake, g[0] < after_work, -g[0] if late else g[0]))
        by_end = {s.end: s for s in self.slots}
        by_start = {s.start: s for s in self.slots}

        for pause in dict.fromkeys((buffer, min(buffer, TIGHT_BREAK))):
            for start, end in gaps:
                before, after = by_end.get(start), by_start.get(end)
                low = start + (pause if before and before.kind != "sleep" else 0)
                high = end - (pause if after and after.kind != "sleep" else 0)
                at = (high - item.minutes) // STEP * STEP if late else -(-low // STEP) * STEP
                if at >= low and at + item.minutes <= high:
                    return self.put(item.kind, item.title, at, at + item.minutes, fixed=False)
        longest = max((end - start for start, end in gaps), default=0)
        self.conflict(item.kind, item.title, item.minutes, f"No room: the longest free time is {longest} min")


def layout_week(spec: WeekSpec) -> Week:
    week = Week()
    for weekday in EVERY_DAY:
        day = _Day(weekday, week)
        if spec.sleep_start > spec.sleep_end:  # over midnight
            if spec.sleep_end:
                day.put("sleep", "Sleep", 0, spec.sleep_end)
            day.put("sleep", "Sleep", spec.sleep_start, DAY)
        else:
            day.put("sleep", "Sleep", spec.sleep_start, spec.sleep_end)

        for work in spec.work:
            if weekday not in work.days:
                continue
            leave = work.start - work.commute
            day.put_fixed("work", "Work", work.start, work.end)
            if work.prep:
                day.put_fixed("prep", "Getting ready", leave - work.prep, leave)
            if work.commute:
                day.put_fixed("commute", "Commute", leave, work.start)
                day.put_fixed("commute", "Commute home", work.end, work.end + work.commute)

        items = [i for i in spec.items if weekday in i.days]
        for item in sorted((i for i in items if i.start is not None), key=lambda i: i.kind != "meal"):
            day.put_fixed(item.kind, item.title, item.start, item.start + item.minutes)
        flexible = [i for i in items if i.start is None]
        flexible.sort(key=lambda i: (_RANK.index(i.kind) if i.kind in _RANK else -1, -i.minutes))
        for item in flexible:
            day.put_flexible(item, spec.buffer)
        week.slots += sorted(day.slots, key=lambda s: s.start)
    return week
