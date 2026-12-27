"""Work schedule and how much time a day leaves for tasks."""

from dataclasses import dataclass
from datetime import date, time
from typing import Literal

from app.apps.tasks.calendar.events import EventSpan, busy_intervals, busy_minutes


@dataclass(frozen=True)
class WorkSchedule:
    # ISO weekdays, 1 = Monday … 7 = Sunday.
    work_days: tuple[int, ...] = (1, 2, 3, 4, 5)
    work_start: time = time(9)
    work_end: time = time(17)
    task_minutes_workday: int = 180
    task_minutes_day_off: int = 360


DEFAULT_SCHEDULE = WorkSchedule()


#: day_off = paid leave or a holiday.
AbsenceKind = Literal["day_off", "sick", "unpaid"]


@dataclass(frozen=True)
class DayOff:
    start: date
    end: date
    label: str = ""
    kind: AbsenceKind = "day_off"


def day_off_on(day: date, days_off: list[DayOff]) -> DayOff | None:
    """The absence on `day`, if any; sick leave wins over unpaid leave, and that over a paid day off."""
    found = [off for off in days_off if off.start <= day <= off.end]
    return min(found, key=lambda off: ("sick", "unpaid", "day_off").index(off.kind), default=None)


def is_work_day(day: date, schedule: WorkSchedule, days_off: list[DayOff]) -> bool:
    if day_off_on(day, days_off):
        return False
    return day.isoweekday() in schedule.work_days


def capacity_minutes(day: date, schedule: WorkSchedule, days_off: list[DayOff]) -> int:
    """Minutes the user wants to spend on tasks that day; none on a sick day."""
    off = day_off_on(day, days_off)
    if off and off.kind == "sick":
        return 0
    if is_work_day(day, schedule, days_off):
        return schedule.task_minutes_workday
    return schedule.task_minutes_day_off


def event_minutes(day: date, events: list[EventSpan], schedule: WorkSchedule, days_off: list[DayOff]) -> int:
    """Task time that events take on `day` (outside work hours on a work day)."""
    hours = (schedule.work_start, schedule.work_end) if is_work_day(day, schedule, days_off) else None
    return busy_minutes(events, day, hours)


@dataclass(frozen=True)
class PlannedDay:
    """A day of the week plan, as far as task time is concerned."""

    work_day: bool
    #: Blocks for chores, in minutes from midnight: the time for tasks.
    chores: tuple[tuple[int, int], ...] = ()


@dataclass(frozen=True)
class DayTime:
    is_work_day: bool
    capacity_min: int
    #: Task time that events take.
    event_min: int


def day_time(
    day: date,
    schedule: WorkSchedule,
    days_off: list[DayOff],
    events: list[EventSpan],
    planned: PlannedDay | None = None,
) -> DayTime:
    """Time for tasks on `day`: the plan's chores blocks, or the work schedule on days without a plan."""
    if planned is None:
        return DayTime(
            is_work_day(day, schedule, days_off),
            capacity_minutes(day, schedule, days_off),
            event_minutes(day, events, schedule, days_off),
        )
    off = day_off_on(day, days_off)
    if off and off.kind == "sick":
        return DayTime(False, 0, 0)
    chores = sum(end - start for start, end in planned.chores)
    busy = busy_intervals(events, day)
    left = sum(_uncovered(start, end, busy) for start, end in planned.chores)
    return DayTime(planned.work_day, chores, chores - left)


def _uncovered(start: int, end: int, busy: list[tuple[int, int]]) -> int:
    """Minutes of [start, end) that no busy interval covers."""
    free, at = 0, start
    for low, high in sorted(busy):
        if high <= at or low >= end:
            continue
        free += max(0, low - at)
        at = max(at, high)
    return free + max(0, end - at)
