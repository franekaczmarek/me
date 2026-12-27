"""Finds hours for tasks in the chores blocks of the week plan. Pure functions.

On days without a plan a task only gets the day (as long as the day has task time left).
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, timedelta

from app.apps.tasks.calendar.plan_layout import TIGHT_BREAK, merged
from app.apps.tasks.todo.schemas import Task

#: Length of a task without an estimate.
DEFAULT_MINUTES = 30
#: A deadline this close goes before everything else.
URGENT_DAYS = 2
#: Tasks start on round times.
STEP = 5

_PRIORITY = {"high": 0, "normal": 1, "low": 2}


def minutes_of(task: Task) -> int:
    return task.duration_min or DEFAULT_MINUTES


@dataclass
class Room:
    """The task time of one day."""

    day: date
    #: Chores time free of events, in minutes from midnight; None = a day without a plan.
    windows: list[tuple[int, int]] | None
    #: Minutes left on a day without a plan.
    left: int = 0
    #: Tasks that already have their hours.
    taken: list[tuple[int, int]] = field(default_factory=list)
    #: Minutes promised to tasks of this day that have no hour yet.
    reserved: int = 0

    def _free(self, pause: int) -> list[tuple[int, int]]:
        free = list(self.windows or [])
        for low, high in merged((a - pause, b + pause) for a, b in self.taken):
            free = [part for a, b in free for part in ((a, min(b, low)), (max(a, high), b)) if part[1] > part[0]]
        return free

    def put(self, minutes: int, pause: int) -> tuple[bool, int | None]:
        """(whether it fits, the start in minutes or None on a day without a plan); takes the place."""
        if self.windows is None:
            if self.left - self.reserved < minutes:
                return False, None
            self.left -= minutes
            return True, None
        for gap in dict.fromkeys((pause, min(pause, TIGHT_BREAK))):
            free = self._free(gap)
            if sum(b - a for a, b in free) - self.reserved < minutes:
                continue
            for start, end in free:
                at = -(-start // STEP) * STEP
                if at + minutes <= end:
                    self.taken.append((at, at + minutes))
                    return True, at
        return False, None


@dataclass(frozen=True)
class Placed:
    task: Task
    day: date
    #: Minutes from midnight; None = only the day.
    start: int | None


@dataclass(frozen=True)
class Unplaced:
    task: Task
    reason: str


def minus(windows: Iterable[tuple[int, int]], busy: Iterable[tuple[int, int]]) -> list[tuple[int, int]]:
    """The windows without the busy times."""
    free = merged(windows)
    for low, high in merged(busy):
        free = [part for a, b in free for part in ((a, min(b, low)), (max(a, high), b)) if part[1] > part[0]]
    return free


def is_pinned(task: Task) -> bool:
    """Stays on its day: fixed by the user, or an occurrence of a routine."""
    return task.fixed_day or task.routine_id is not None


def by_importance(today: date):
    """Sort key: tied to a day, then urgent, then important, then by deadline; long ones first among equals."""
    soon = today + timedelta(days=URGENT_DAYS)

    def key(t: Task) -> tuple:
        urgent = t.deadline is not None and t.deadline <= soon
        return (not is_pinned(t), not urgent, _PRIORITY[t.priority], t.deadline or date.max, -minutes_of(t), t.created_at)

    return key


def _days_for(task: Task, today: date, rooms: list[Room]) -> list[Room]:
    """Days to try, best first: the task's own day, later ones, then earlier ones; never after its deadline."""
    if is_pinned(task):
        return [r for r in rooms if r.day == task.planned_date]
    # A deadline already missed can't be met by any day.
    if task.deadline and task.deadline >= today:
        rooms = [r for r in rooms if r.day <= task.deadline]
    if task.planned_date is None or task.planned_date < today:
        return rooms
    return [r for r in rooms if r.day >= task.planned_date] + [r for r in rooms if r.day < task.planned_date][::-1]


def schedule(tasks: list[Task], rooms: list[Room], today: date, pause: int) -> tuple[list[Placed], list[Unplaced]]:
    """Places the tasks, most important first. `rooms` are in date order and get filled."""
    placed: list[Placed] = []
    unplaced: list[Unplaced] = []
    for task in sorted(tasks, key=by_importance(today)):
        options = _days_for(task, today, rooms)
        for room in options:
            fits, start = room.put(minutes_of(task), pause)
            if fits:
                placed.append(Placed(task, room.day, start))
                break
        else:
            unplaced.append(Unplaced(task, _why(task, today, rooms)))
    placed.sort(key=lambda p: (p.day, p.start if p.start is not None else -1))
    return placed, unplaced


def _why(task: Task, today: date, rooms: list[Room]) -> str:
    longest = max((b - a for r in rooms for a, b in r.windows or []), default=0)
    if all(r.windows is not None for r in rooms) and longest < minutes_of(task):
        return f"Longer than any chores block (at most {longest} min)" if longest else "There is no time for chores"
    if is_pinned(task):
        return "No room on its day"
    if task.deadline and task.deadline >= today and rooms and task.deadline < rooms[-1].day:
        return "No room before its deadline"
    return "No room in these days"
