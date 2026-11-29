"""Household leaderboard: shared tasks done per person this week or month.

Only shared tasks count (private ones stay private). A task counts for whoever ticked it off.
"""

from datetime import date, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import BaseModel

from app.apps.tasks.todo.schemas import TASK_COLUMNS, Task
from app.apps.tasks.todo.stats import completed_on, is_on_time
from app.core.supabase import SupabaseDep, parallel
from app.ecosystem.households import member_name, rpc

router = APIRouter(prefix="/todo", tags=["todo"])

Period = Literal["week", "month"]


class Person(BaseModel):
    user_id: UUID
    name: str
    color: str
    is_me: bool
    done: int
    minutes: int
    on_time: int
    #: Share of their done tasks finished on time; None when nothing was done.
    on_time_rate: float | None


class Leaderboard(BaseModel):
    period: Period
    start: date
    end: date
    #: Most done first; empty without a household.
    people: list[Person]


def period_start(today: date, period: Period) -> date:
    """Monday of this week, or the first of this month."""
    return today - timedelta(days=today.weekday()) if period == "week" else today.replace(day=1)


def rank(tasks: list[Task], members: list[dict[str, Any]], me: str, start: date, today: date) -> list[Person]:
    """Everyone in the household (also with nothing done), most done first, then most minutes."""
    people = []
    for m in members:
        theirs = [
            t
            for t in tasks
            if t.household_id is not None
            and t.status == "done"
            and str(t.completed_by) == str(m["user_id"])
            and (day := completed_on(t)) is not None
            and start <= day <= today
        ]
        on_time = sum(1 for t in theirs if is_on_time(t))
        people.append(
            Person(
                user_id=m["user_id"],
                name=member_name(m),
                color=m["color"],
                is_me=str(m["user_id"]) == str(me),
                done=len(theirs),
                minutes=sum(t.duration_min or 0 for t in theirs),
                on_time=on_time,
                on_time_rate=round(on_time / len(theirs), 3) if theirs else None,
            )
        )
    return sorted(people, key=lambda p: (-p.done, -p.minutes, p.name.lower()))


@router.get("/leaderboard", response_model=Leaderboard)
def read_leaderboard(
    db: SupabaseDep,
    today: date | None = None,
    period: Annotated[Period, Query()] = "week",
) -> Leaderboard:
    day = today or date.today()
    start = period_start(day, period)
    members, rows = parallel(
        lambda: rpc(db, "household_member_list"),
        lambda: db.rest(
            "GET",
            "todo_tasks",
            params={
                "select": TASK_COLUMNS,
                "household_id": "not.is.null",
                "status": "eq.done",
                # A day early: a task ticked off on a past day counts on that day (noon UTC).
                "completed_at": f"gte.{start - timedelta(days=1)}T00:00:00Z",
            },
        ),
    )
    tasks = [Task(**r) for r in rows]
    return Leaderboard(period=period, start=start, end=day, people=rank(tasks, members, db.user_id, start, day))
