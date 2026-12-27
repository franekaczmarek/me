"""The plan that adjusts itself: things not done, or pushed out by longer work or an event, get another place.

Pure functions, plain rules. A thing looks for free time later the same day, then on the next days, then takes the
place of something strictly lower in the ranking (which looks for free time itself). Nothing is moved from the same
place twice, so changes can't go round in circles and an undone one isn't repeated.
"""

from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from typing import Any, Literal
from uuid import uuid4

from app.apps.tasks.calendar.capacity import DayOff, day_off_on
from app.apps.tasks.calendar.plan_days import Plan, day_blocks, plan_on
from app.apps.tasks.calendar.plan_layout import DAY, TIGHT_BREAK, WORK_KINDS, free_gaps
from app.apps.tasks.calendar.task_slots import STEP, URGENT_DAYS, is_pinned, minus, minutes_of
from app.apps.tasks.todo.schemas import Task

#: Kinds in the ranking, the most important first; other kinds never move.
DEFAULT_RANKING = ("chores", "study", "activity", "reading", "leisure")
#: Kinds that are ticked off, so they can be missed. The rest counts as done.
TICKED = ("chores", "study", "activity", "reading")
#: Minutes after its end before a thing counts as not done.
GRACE = 30
#: How far things are moved, and how long a missed one is made up for.
DAYS = 7
PAUSE = 10
#: Hours used on a day without sleep in its plan.
WAKING = (8 * 60, 22 * 60)

LATE = "Not done in time"


@dataclass(eq=False)
class Thing:
    """Something in a day: an event, a block of the plan or a task with an hour. Moves while replanning."""

    type: Literal["event", "block", "extra", "task"]
    id: str
    kind: str
    title: str
    day: date
    start: int
    end: int
    rank: int = 0
    movable: bool = False
    done: bool = False
    #: Its time on this day differs from the usual week.
    changed: bool = False
    #: The template block and day it stands for (blocks and extras).
    source: tuple[str, date] | None = None
    task: Task | None = None
    plan_id: str = ""
    dropped: bool = False
    reason: str = ""
    group: str = ""

    def __post_init__(self) -> None:
        self.origin = (self.day, self.start, self.end)

    @property
    def length(self) -> int:
        return self.end - self.start

    @property
    def key(self) -> str:
        day, start, _ = self.origin
        return f"{self.type}:{self.id}:{day}:{start}"

    @property
    def series(self) -> tuple[str, str]:
        return self.kind, self.title.casefold()

    @property
    def moved(self) -> bool:
        return self.dropped or (self.day, self.start) != self.origin[:2]

    def overlaps(self, other: "Thing", pause: int = 0) -> bool:
        return self.start < other.end + pause and other.start < self.end + pause


@dataclass(frozen=True)
class Past:
    """A change made before: `key` = the thing at its old place."""

    key: str
    kind: str
    title: str
    from_day: date
    from_min: int


@dataclass
class Situation:
    today: date
    #: Minutes from midnight, local.
    now: int
    plans: list[Plan]
    days_off: list[DayOff]
    #: Timed events per day, (from, to, title).
    events: dict[date, list[tuple[int, int, str]]]
    #: The user's tasks with a day around today, open and done.
    tasks: list[Task]
    ranking: tuple[str, ...] = DEFAULT_RANKING
    #: Things that ended before this are left alone.
    since: datetime = datetime.min
    past: list[Past] = field(default_factory=list)


@dataclass(frozen=True)
class Change:
    group: str
    key: str
    kind: str
    title: str
    from_day: date
    from_min: int
    #: None = there was no room.
    to_day: date | None
    to_min: int | None
    reason: str
    ops: list[dict[str, Any]]


@dataclass(frozen=True)
class NoRoom:
    kind: str
    title: str
    day: date


@dataclass
class Result:
    changes: list[Change] = field(default_factory=list)
    unplaced: list[NoRoom] = field(default_factory=list)


def _rank(ranking: tuple[str, ...], kind: str, importance: str) -> int:
    if importance == "high":
        return 0
    if importance == "low":
        return len(ranking) + 1
    return ranking.index(kind) + 1 if kind in ranking else 0


def _task_rank(ranking: tuple[str, ...], task: Task, today: date) -> int:
    """Tasks are chores; important ones and close deadlines go before the whole ranking."""
    urgent = task.deadline is not None and task.deadline <= today + timedelta(days=URGENT_DAYS)
    return 0 if urgent or task.priority == "high" else _rank(ranking, "chores", "normal")


def _round_up(minutes: int) -> int:
    return -(-minutes // STEP) * STEP


class _Board:
    def __init__(self, s: Situation) -> None:
        self.s = s
        self.days: dict[date, list[Thing]] = {}
        self.all: list[Thing] = []
        self.keys = {p.key for p in s.past}
        #: Days things can be put on.
        self.open: list[date] = []
        self.sick: set[date] = set()
        for n in range(-DAYS, DAYS + 1):
            day = s.today + timedelta(days=n)
            off = day_off_on(day, s.days_off)
            if off and off.kind == "sick":
                # What happens to a sick day is the user's answer, not ours.
                self.sick.add(day)
            elif n >= 0 and plan_on(day, s.plans):
                self.open.append(day)
            self.days[day] = self._things(day)
            self.all += self.days[day]

    def _things(self, day: date) -> list[Thing]:
        s = self.s
        out = [Thing("event", "", "event", title, day, a, b) for a, b, title in s.events.get(day, [])]
        if plan := plan_on(day, s.plans):
            for b in day_blocks(day, plan, s.days_off):
                out.append(
                    Thing(
                        "block" if b.block_id else "extra", b.block_id or b.override_id, b.kind, b.title, day, b.start, b.end,
                        rank=_rank(s.ranking, b.kind, b.importance), movable=b.kind in DEFAULT_RANKING, done=b.done,
                        changed=b.override_id is not None, plan_id=plan.id,
                        source=(b.block_id, day) if b.block_id else (b.source_block_id, b.source_day) if b.source_block_id else None,
                    )
                )
        for t in s.tasks:
            if t.planned_date == day and t.planned_time and t.status in ("open", "done"):
                start = t.planned_time.hour * 60 + t.planned_time.minute
                out.append(
                    Thing(
                        "task", str(t.id), "task", t.title, day, start, min(DAY, start + minutes_of(t)),
                        rank=_task_rank(s.ranking, t, s.today), movable=not is_pinned(t), done=t.status == "done", task=t,
                    )
                )
        for t in out:
            t.movable = t.movable and not t.done and t.key not in self.keys
        return out

    # --- looking for room -----------------------------------------------------------

    def _earliest(self, day: date) -> int:
        return self.s.now if day == self.s.today else 0

    def _gaps(self, day: date, pause: int) -> list[tuple[int, int]]:
        """Free time with breaks around what is there; sleep needs no break."""
        things = self.days[day]
        busy = [(t.start, t.end) if t.kind == "sleep" else (max(0, t.start - pause), t.end + pause) for t in things]
        busy.append((0, self._earliest(day)))
        if not any(t.kind == "sleep" for t in things):
            busy += [(0, WAKING[0]), (WAKING[1], DAY)]
        return free_gaps(busy)

    def _task_time(self, day: date, pause: int) -> list[tuple[int, int]]:
        """Chores blocks without the tasks and events in them."""
        things = self.days[day]
        chores = [(t.start, t.end) for t in things if t.kind == "chores" and not t.done]
        taken = [(t.start - pause, t.end + pause) for t in things if t.type in ("task", "event")]
        return minus(chores, [*taken, (0, self._earliest(day))])

    def find(self, thing: Thing, day: date) -> int | None:
        for look in (self._task_time, self._gaps) if thing.type == "task" else (self._gaps,):
            for pause in (PAUSE, TIGHT_BREAK):
                for low, high in look(day, pause):
                    if (at := _round_up(low)) + thing.length <= high:
                        return at
        return None

    def days_for(self, thing: Thing) -> list[date]:
        """Its own day (or today), later ones, then earlier ones."""
        days = self.open
        if thing.task and thing.task.deadline and thing.task.deadline >= self.s.today:
            days = [d for d in days if d <= thing.task.deadline]
        if thing.source:
            days = [d for d in days if d <= thing.source[1] + timedelta(days=DAYS)]
        own = max(thing.origin[0], self.s.today)
        return [d for d in days if d >= own] + [d for d in days if d < own][::-1]

    # --- moving ---------------------------------------------------------------------

    def take(self, thing: Thing) -> None:
        self.days[thing.day].remove(thing)

    def put(self, thing: Thing, day: date, start: int) -> None:
        thing.day, thing.start, thing.end = day, start, start + thing.length
        self.days[day].append(thing)

    def settle(self, thing: Thing) -> bool:
        """Puts a thing (taken off the board) into free time."""
        for day in self.days_for(thing):
            if (at := self.find(thing, day)) is not None:
                self.put(thing, day, at)
                return True
        return False

    def replace(self, thing: Thing) -> bool:
        """Puts a thing in the place of one strictly lower in the ranking, which then looks for free time."""
        lower = [t for day in self.days_for(thing) for t in self.days[day] if t.rank > thing.rank and self.can_give_way(t)]
        for other in sorted(lower, key=lambda t: (-t.rank, t.day, t.start)):
            day, start = other.day, other.start
            self.take(other)
            at = self.find(thing, day)
            if at is None:
                self.put(other, day, start)
                continue
            self.put(thing, day, at)
            thing.reason += f", took the place of {other.title}"
            other.reason, other.group = f"Made room for {thing.title}", thing.group
            other.dropped = not self.settle(other)
            return True
        return False

    def can_give_way(self, t: Thing) -> bool:
        return t.movable and not t.moved and t.start >= self._earliest(t.day) and not self.inside(t)

    def inside(self, block: Thing) -> list[Thing]:
        """Tasks that have their hours in a chores block."""
        if block.kind != "chores":
            return []
        return [t for t in self.days[block.day] if t.type == "task" and block.start <= t.start < block.end]

    # --- pushed out -----------------------------------------------------------------

    def in_the_way(self, thing: Thing) -> Thing | None:
        """The event or work that now takes a thing's time. A task put into usual work hours is there on purpose."""
        for t in self.days[thing.day]:
            work = t.kind in WORK_KINDS and (t.changed or thing.type != "task")
            if (t.type == "event" or work) and thing.overlaps(t):
                return t
        return None

    def push_day(self, day: date) -> list[Thing]:
        """Moves what is pushed out later the same day, together with what follows; what can't stay is returned."""
        ahead = [t for t in self.days[day] if t.movable and t.start >= self._earliest(day)]
        out = {t: other for t in ahead if (other := self.in_the_way(t))}
        if not out:
            return []
        group = str(uuid4())
        for t, other in out.items():
            t.reason, t.group = f"{other.title} takes its time", group
        for pause in (PAUSE, TIGHT_BREAK):
            if places := self._push(day, ahead, set(out), pause):
                for t, start in places.items():
                    t.reason, t.group = t.reason or "Moved along with the rest of the day", group
                    t.start, t.end = start, start + t.length
                return []
        return list(out)

    def _push(self, day: date, ahead: list[Thing], out: set[Thing], pause: int) -> dict[Thing, int] | None:
        within = {t: block for block in ahead for t in self.inside(block) if t in ahead}
        units = sorted((t for t in ahead if t not in within), key=lambda t: (t.start, t.end))
        limit = DAY if any(t.kind == "sleep" for t in self.days[day]) else WAKING[1]
        still = [t for t in self.days[day] if t not in ahead]
        placed: list[tuple[int, int]] = []
        moved: list[tuple[int, int]] = []
        places: dict[Thing, int] = {}
        for unit in units:
            if unit not in out and not any(unit.start < b + TIGHT_BREAK and a < unit.end for a, b in moved):
                placed.append((unit.start, unit.end))
                continue
            # Tasks tied to the day may sit in the chores block they belong to.
            walls = [(t.start, t.end, 0 if t.kind == "sleep" else pause) for t in still if unit.kind != "chores" or t.type != "task"]
            walls += [(a, b, pause) for a, b in placed]
            at = unit.start
            while hit := next((w for w in walls if at < w[1] + w[2] and w[0] < at + unit.length + w[2]), None):
                at = _round_up(hit[1] + hit[2])
            if at + unit.length > limit:
                return None
            placed.append((at, at + unit.length))
            moved.append((at, at + unit.length))
            if at != unit.start:
                places[unit] = at
                places |= {t: t.start + at - unit.start for t, block in within.items() if block is unit}
        return places

    # --- not done -------------------------------------------------------------------

    def missed(self) -> list[Thing]:
        """Things past their time and not ticked off; of a repeated block only the last one."""
        s = self.s
        now = datetime.combine(s.today, time()) + timedelta(minutes=s.now)
        extras = [t for things in self.days.values() for t in things if t.type == "extra" and t.source]
        made_up = {t.source for t in extras}
        pending = {t.series for t in extras if not t.done and self._ends(t) + timedelta(minutes=GRACE) > now}
        blocks: dict[tuple[str, str], Thing] = {}
        out = []
        for day, things in self.days.items():
            if day > s.today or day in self.sick:
                continue
            for t in things:
                ends = self._ends(t)
                if not t.movable or ends + timedelta(minutes=GRACE) > now or ends <= s.since:
                    continue
                if t.type == "task":
                    out.append(t)
                elif t.type == "extra":
                    # Made up for at most DAYS days after the day it was missed.
                    if t.source and t.source[1] + timedelta(days=DAYS) >= s.today:
                        out.append(t)
                elif t.kind in TICKED and t.source not in made_up and not self._used(t) and not self._later(t):
                    if t.series not in blocks or self._ends(blocks[t.series]) < ends:
                        blocks[t.series] = t
        return out + [t for series, t in blocks.items() if series not in pending]

    def _ends(self, t: Thing) -> datetime:
        return datetime.combine(t.day, time()) + timedelta(minutes=t.end)

    def _used(self, block: Thing) -> bool:
        """Chores time is judged by its tasks: with an hour in it, or done that day."""
        if block.kind != "chores":
            return False
        # A task that was moved out of it is looked after on its own.
        moved = any(p.kind == "task" and p.from_day == block.day and block.start <= p.from_min < block.end for p in self.s.past)
        return moved or bool(self.inside(block)) or any(t.planned_date == block.day and t.status == "done" for t in self.s.tasks)

    def _later(self, block: Thing) -> bool:
        """A later one of the same series was already taken care of: missed ones don't pile up."""
        return any((p.kind, p.title.casefold()) == block.series and p.from_day > block.day for p in self.s.past)


def replan(s: Situation) -> Result:
    board = _Board(s)
    waiting = [t for day in board.open for t in board.push_day(day)]
    pushed = set(waiting)
    for t in board.missed():
        t.reason, t.group = LATE, str(uuid4())
        waiting.append(t)

    result = Result()
    waiting.sort(key=lambda t: (t.rank, (t.task and t.task.deadline) or date.max, t.origin))
    # Everything that has to move leaves its place first, so it doesn't stand in anyone's way.
    for t in waiting:
        board.take(t)
    for t in waiting:
        if board.settle(t) or board.replace(t):
            continue
        if t in pushed:
            t.dropped = True
            continue
        # Stays missed; tried again on the next run.
        result.unplaced.append(NoRoom(t.kind, t.title, t.origin[0]))
        board.days[t.day].append(t)

    result.changes = [_change(t, s) for t in board.all if t.moved]
    result.changes.sort(key=lambda c: (c.from_day, c.from_min))
    return result


def _change(t: Thing, s: Situation) -> Change:
    day, start, end = t.origin
    return Change(
        t.group, t.key, t.kind, t.title, day, start, None if t.dropped else t.day, None if t.dropped else t.start, t.reason, _ops(t, s)
    )


def _ops(t: Thing, s: Situation) -> list[dict[str, Any]]:
    """What to save, with the state before, so it can be checked and undone (see `calendar_plan_step` in SQL)."""
    day, start, end = t.origin
    if t.type == "task":
        before = {
            "planned_date": day.isoformat(), "planned_time": t.task.planned_time.isoformat(),
            "postponed_count": t.task.postponed_count,
        }
        to = {"planned_date": t.day.isoformat(), "planned_time": None if t.dropped else time(t.start // 60, t.start % 60).isoformat()}
        return [{"type": "task", "id": t.id, "before": before, "after": to}]

    def extra(on: date, low: int, high: int) -> dict[str, Any]:
        return {
            "plan_id": t.plan_id if on == day and t.type == "extra" else plan_on(on, s.plans).id, "day": on.isoformat(),
            "kind": t.kind, "title": t.title, "start_min": low, "end_min": high,
            "source_block_id": t.source[0] if t.source else None,
            "source_day": t.source[1].isoformat() if t.source else None,
        }

    after = None if t.dropped else extra(t.day, t.start, t.end)
    if t.type == "extra":
        return [{"type": "extra", "id": t.id, "before": extra(day, start, end), "after": after}]
    before = {"start_min": start, "end_min": end} if t.changed else None
    here = not t.dropped and t.day == day
    ops = [{
        "type": "block", "id": t.id, "day": day.isoformat(), "before": before,
        "after": {"start_min": t.start if here else None, "end_min": t.end if here else None},
    }]
    if after and not here:
        ops.append({"type": "extra", "id": str(uuid4()), "before": None, "after": after})
    return ops
