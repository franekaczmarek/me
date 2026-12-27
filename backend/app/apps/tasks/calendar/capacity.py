"""Work schedule and how much time a day leaves for tasks."""

from dataclasses import dataclass
from datetime import date, time
from typing import Literal

from app.apps.tasks.calendar.events import EventSpan, busy_minutes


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
