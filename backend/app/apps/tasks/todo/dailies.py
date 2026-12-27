"""Daily things: tiny everyday to-dos and habits (take pills, drink 2 l of water, no sweets).

Kept apart from tasks: they have their own statistics, take no planned time and are never shared.
"""

from collections.abc import Collection
from datetime import date, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import AfterValidator, BaseModel, Field, model_validator

from app.apps.tasks.todo.routines import TodayParam, Weekday
from app.apps.tasks.todo.schemas import Title
from app.core.supabase import SupabaseDep, one_or_404

router = APIRouter(prefix="/todo/dailies", tags=["todo"])

DAILIES = "todo_dailies"
CHECKS = "todo_daily_checks"
COLUMNS = "id,title,weekdays,starts_on"

#: Days shown in the grid; the same days can still be ticked off (today and the 6 before).
GRID_DAYS = 7
RATE_DAYS = 30
#: How far back a streak is counted (stays under PostgREST's 1000 rows per embedded list).
HISTORY_DAYS = 400

Weekdays = Annotated[list[Weekday], Field(min_length=1), AfterValidator(lambda days: sorted(set(days)))]


class DailyCreate(BaseModel):
    title: Title
    weekdays: Weekdays = [1, 2, 3, 4, 5, 6, 7]


class DailyUpdate(BaseModel):
    title: Title | None = None
    weekdays: Weekdays | None = None

    @model_validator(mode="after")
    def _not_null(self) -> "DailyUpdate":
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class DailyRow(BaseModel):
    id: UUID
    title: str
    weekdays: list[int]
    starts_on: date


class DailyDay(BaseModel):
    date: date
    #: "off" = not due that day (another weekday, or before it was added).
    status: Literal["done", "open", "off"]


class Daily(DailyRow):
    #: The last 7 days, oldest first; the last one is today.
    week: list[DailyDay]
    #: Due days done in a row; today doesn't break it while still open.
    streak: int
    #: Share of the due days of the last 30 that were done; None before the first one counts.
    rate: float | None


class Dailies(BaseModel):
    today: date
    items: list[Daily]


def is_due(item: DailyRow, day: date) -> bool:
    return day >= item.starts_on and day.isoweekday() in item.weekdays


def summarize(item: DailyRow, done: Collection[date], today: date) -> Daily:
    """The grid, streak and rate of one daily thing. Ticks on days it isn't due are ignored."""

    def day_status(day: date) -> Literal["done", "open", "off"]:
        if not is_due(item, day):
            return "off"
        return "done" if day in done else "open"

    # Newest first; today counts only once it's done.
    days = [(d, day_status(d)) for d in (today - timedelta(n) for n in range(HISTORY_DAYS))]
    counted = [(d, s) for d, s in days if s != "off" and not (d == today and s == "open")]
    streak = next((i for i, (_, s) in enumerate(counted) if s == "open"), len(counted))
    recent = [s for d, s in counted if d > today - timedelta(RATE_DAYS)]
    return Daily(
        **item.model_dump(),
        week=[DailyDay(date=d, status=s) for d, s in reversed(days[:GRID_DAYS])],
        streak=streak,
        rate=round(recent.count("done") / len(recent), 3) if recent else None,
    )


@router.get("", response_model=Dailies)
def list_dailies(db: SupabaseDep, today: TodayParam = None) -> Dailies:
    day = today or date.today()
    rows = db.rest(
        "GET",
        DAILIES,
        params={
            "select": f"{COLUMNS},{CHECKS}(day)",
            f"{CHECKS}.day": f"gt.{day - timedelta(HISTORY_DAYS)}",
            "order": "created_at.asc",
        },
    )
    return Dailies(
        today=day,
        items=[summarize(DailyRow(**r), {date.fromisoformat(c["day"]) for c in r[CHECKS]}, day) for r in rows],
    )


@router.post("", response_model=DailyRow, status_code=status.HTTP_201_CREATED)
def create_daily(body: DailyCreate, db: SupabaseDep, today: TodayParam = None) -> Any:
    data = {**body.model_dump(), "starts_on": (today or date.today()).isoformat()}
    return db.rest("POST", DAILIES, params={"select": COLUMNS}, json=data)[0]


@router.patch("/{daily_id}", response_model=DailyRow)
def update_daily(daily_id: UUID, body: DailyUpdate, db: SupabaseDep) -> Any:
    changes = body.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "No fields to update")
    rows = db.rest("PATCH", DAILIES, params={"id": f"eq.{daily_id}", "select": COLUMNS}, json=changes)
    return one_or_404(rows, "Daily thing")


@router.delete("/{daily_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_daily(daily_id: UUID, db: SupabaseDep) -> Response:
    """Removes it together with its history."""
    one_or_404(db.rest("DELETE", DAILIES, params={"id": f"eq.{daily_id}", "select": "id"}), "Daily thing")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def _check_day(db: SupabaseDep, daily_id: UUID, day: date, today: date) -> None:
    """Only due days of the grid can change."""
    if not today - timedelta(GRID_DAYS) < day <= today:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Only the last {GRID_DAYS} days can be changed")
    rows = db.rest("GET", DAILIES, params={"id": f"eq.{daily_id}", "select": COLUMNS})
    if not is_due(DailyRow(**one_or_404(rows, "Daily thing")), day):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "It isn't due on that day")


@router.put("/{daily_id}/checks/{day}", status_code=status.HTTP_204_NO_CONTENT)
def check_daily(daily_id: UUID, day: date, db: SupabaseDep, today: TodayParam = None) -> Response:
    _check_day(db, daily_id, day, today or date.today())
    db.rest(
        "POST",
        CHECKS,
        params={"on_conflict": "daily_id,day"},
        json={"daily_id": str(daily_id), "day": day.isoformat()},
        prefer="resolution=ignore-duplicates,return=minimal",
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/{daily_id}/checks/{day}", status_code=status.HTTP_204_NO_CONTENT)
def uncheck_daily(daily_id: UUID, day: date, db: SupabaseDep, today: TodayParam = None) -> Response:
    _check_day(db, daily_id, day, today or date.today())
    db.rest(
        "DELETE", CHECKS, params={"daily_id": f"eq.{daily_id}", "day": f"eq.{day}"}, prefer="return=minimal"
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
