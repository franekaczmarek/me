"""Request/response models for the to-do API."""

from datetime import date, datetime, time
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import AfterValidator, BaseModel, Field, StringConstraints, model_validator

from app.apps.tasks.calendar.capacity import AbsenceKind

Priority = Literal["low", "normal", "high"]
Status = Literal["open", "done", "missed"]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Notes = Annotated[str, StringConstraints(max_length=5000)]
#: Seconds don't matter in a day plan.
LocalTime = Annotated[time, AfterValidator(lambda t: t.replace(second=0, microsecond=0, tzinfo=None))]
Duration = Annotated[int, Field(ge=1, le=1440, description="Estimated minutes")]

TASK_COLUMNS = (
    "id,title,notes,planned_date,planned_time,deadline,duration_min,priority,fixed_day,status,completed_at,"
    "first_planned_date,postponed_count,routine_id,occurrence_date,position,created_at,"
    "source_event_id,source_occurrence_date,source_mail_id,user_id,household_id,assignee_id,completed_by,"
    "source_app,source_ref"
)


class TaskCreate(BaseModel):
    title: Title
    notes: Notes = ""
    planned_date: date | None = Field(None, description="Null keeps the task in the inbox")
    planned_time: LocalTime | None = Field(None, description="Local time; needs a planned_date")
    deadline: date | None = None
    duration_min: Duration | None = None
    priority: Priority = "normal"
    fixed_day: bool = Field(False, description="Must happen on its planned day; the planner won't move it")
    household_id: UUID | None = Field(None, description="Shared with this household (the user's own); null = private")
    assignee_id: UUID | None = Field(None, description="The household member it's for; null = anyone")

    @model_validator(mode="after")
    def _fixed_needs_day(self) -> Self:
        if self.fixed_day and not self.planned_date:
            raise ValueError("A task fixed to its day needs a planned_date")
        if self.planned_time and not self.planned_date:
            raise ValueError("A task with a time needs a planned_date")
        if self.assignee_id and not self.household_id:
            raise ValueError("Only a shared task can be assigned")
        return self


class TaskUpdate(BaseModel):
    """Partial update: only fields present in the request change. `planned_date: null` = to the inbox.

    A `planned_date` sent without `planned_time` clears the time: another day, another hour.
    """

    title: Title | None = None
    notes: Notes | None = None
    planned_date: date | None = None
    planned_time: LocalTime | None = None
    deadline: date | None = None
    duration_min: Duration | None = None
    priority: Priority | None = None
    fixed_day: bool | None = None
    position: Annotated[int, Field(ge=0)] | None = None
    #: null = make it private again (to whoever created it).
    household_id: UUID | None = None
    #: null = for anyone in the household.
    assignee_id: UUID | None = None

    @model_validator(mode="after")
    def _no_nulls(self) -> Self:
        for name in ("title", "notes", "priority", "fixed_day", "position"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        if "household_id" in self.model_fields_set and self.household_id is None and self.assignee_id:
            raise ValueError("Only a shared task can be assigned")
        if self.planned_time and "planned_date" in self.model_fields_set and self.planned_date is None:
            raise ValueError("A task with a time needs a planned_date")
        return self


class Task(BaseModel):
    id: UUID
    title: str
    notes: str
    planned_date: date | None
    #: Local time on that day; null = any time.
    planned_time: time | None = None
    deadline: date | None
    duration_min: int | None
    priority: Priority
    fixed_day: bool
    status: Status
    completed_at: datetime | None
    first_planned_date: date | None
    postponed_count: int
    routine_id: UUID | None
    occurrence_date: date | None
    position: int
    created_at: datetime
    #: Created for this calendar event occurrence ("Buy a present" before a birthday).
    source_event_id: UUID | None = None
    source_occurrence_date: date | None = None
    source_mail_id: UUID | None = None
    #: Who created it.
    user_id: UUID | None = None
    #: Shared with this household (null = private).
    household_id: UUID | None = None
    assignee_id: UUID | None = None
    #: Who ticked it off.
    completed_by: UUID | None = None
    #: Made by another app for one of its records (e.g. "budget" + a bill occurrence id).
    source_app: str | None = None
    source_ref: str | None = None


def counts_for(task: Task, user_id: str | UUID) -> bool:
    """Whether a task is the user's to do: their private tasks, and shared ones assigned to them.

    Shared tasks for anyone (or for someone else) show in the list but count toward nobody's
    capacity, statistics or plan.
    """
    return task.household_id is None or (task.assignee_id is not None and str(task.assignee_id) == str(user_id))


class EventChip(BaseModel):
    """A calendar event on a day of the to-do list."""

    id: UUID
    title: str
    color: str
    start_time: time | None
    end_time: time | None
    all_day: bool
    household_id: UUID | None = None


class DayOffInfo(BaseModel):
    kind: AbsenceKind
    label: str


class Day(BaseModel):
    date: date
    is_today: bool
    #: A past day that still has undone tasks.
    is_overdue: bool
    is_work_day: bool
    #: Leave, holiday or sickness on this day (null on a normal weekend).
    day_off: DayOffInfo | None = None
    capacity_min: int
    planned_min: int
    #: Task time taken by calendar events (outside work hours on a work day).
    event_min: int = 0
    events: list[EventChip] = []
    tasks: list[Task]


class DaysFeed(BaseModel):
    today: date
    days: list[Day]
    inbox: list[Task]


def task_row(data: dict[str, Any]) -> dict[str, Any]:
    """JSON-ready DB row from a model dump."""
    def plain(value: Any) -> Any:
        if isinstance(value, (date, time)):
            return value.isoformat()
        return str(value) if isinstance(value, UUID) else value

    return {k: plain(v) for k, v in data.items()}
