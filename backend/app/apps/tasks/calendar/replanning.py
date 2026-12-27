"""The self-adjusting plan over HTTP: run it, see what it changed, undo, and the ranking of kinds.

It runs only when the app asks (opening To-do or the calendar, every few minutes, after changes): rules, not AI.
"""

import json
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import AfterValidator, BaseModel

from app.apps.tasks.calendar.absences import load_days_off
from app.apps.tasks.calendar.events import busy_intervals
from app.apps.tasks.calendar.plans import load_plans
from app.apps.tasks.calendar.replan import DAYS, DEFAULT_RANKING, Change, Past, Result, Situation, replan
from app.apps.tasks.calendar.router import load_occurrences
from app.apps.tasks.todo.schemas import TASK_COLUMNS, Task, counts_for
from app.core.supabase import Supabase, SupabaseDep, parallel

router = APIRouter(prefix="/calendar", tags=["calendar"])

PRIORITIES = "calendar_priorities"
CHANGES = "calendar_plan_changes"
#: Changes not dismissed stay in sight this long after the day they concern.
SHOWN_DAYS = 7

RankedKind = Literal["chores", "study", "activity", "reading", "leisure"]


def _complete(ranking: list[str]) -> list[str]:
    if sorted(ranking) != sorted(DEFAULT_RANKING):
        raise ValueError("Rank every kind once")
    return ranking


class Now(BaseModel):
    #: The user's local date and time.
    today: date
    now: time

    def moment(self) -> datetime:
        return datetime.combine(self.today, self.now.replace(tzinfo=None))


class Priorities(BaseModel):
    ranking: list[RankedKind]
    #: Adjust the plan automatically.
    auto: bool


class PrioritiesIn(Now):
    ranking: Annotated[list[RankedKind], AfterValidator(_complete)]
    auto: bool


class ChangeOut(BaseModel):
    kind: str
    title: str
    from_day: date
    from_min: int
    #: null = there was no room for it.
    to_day: date | None
    to_min: int | None
    reason: str


class ChangeGroup(BaseModel):
    """Changes made for one reason; undone together."""

    id: UUID
    changes: list[ChangeOut]


class NoRoomOut(BaseModel):
    kind: str
    title: str
    day: date


class Replanned(BaseModel):
    auto: bool
    #: Something moved just now, so what is on the screen is out of date.
    changed: bool
    #: Changes the user hasn't dismissed.
    groups: list[ChangeGroup]
    #: Not done and with no room in the next days.
    unplaced: list[NoRoomOut]


class Undone(BaseModel):
    #: Things put back; 0 = they were changed again since.
    restored: int


# --- loading ------------------------------------------------------------------------


def _priorities(db: Supabase) -> dict[str, Any] | None:
    rows = db.rest("GET", PRIORITIES, params={"select": "ranking,auto,since"})
    return rows[0] if rows else None


def _history(db: Supabase) -> list[dict[str, Any]]:
    return db.rest(
        "GET",
        CHANGES,
        params={
            "select": "group_id,key,kind,title,from_day,from_min,to_day,to_min,reason,seen_at,undone_at",
            "order": "created_at.desc,seq.asc",
            "limit": "1000",
        },
    )


def _tasks(db: Supabase, start: date, end: date) -> list[Task]:
    rows = db.rest(
        "GET",
        "todo_tasks",
        params={
            "select": TASK_COLUMNS,
            "status": "in.(open,done)",
            "source_app": "is.null",
            "and": f"(planned_date.gte.{start},planned_date.lte.{end})",
        },
    )
    return [t for t in (Task(**r) for r in rows) if counts_for(t, db.user_id)]


def _save(db: Supabase, changes: list[Change]) -> bool:
    """False when another tab was first, or something changed in the meantime: the next run sees it."""
    rows = [json.loads(json.dumps({**c.__dict__, "group_id": c.group, "seq": n}, default=str)) for n, c in enumerate(changes)]
    return bool(db.rest("POST", "rpc/calendar_apply_replan", json={"p_changes": rows}))


def _groups(rows: list[dict[str, Any]], today: date) -> list[ChangeGroup]:
    found: dict[str, ChangeGroup] = {}
    for r in rows:
        old = date.fromisoformat(r["to_day"] or r["from_day"]) < today - timedelta(days=SHOWN_DAYS)
        if r["seen_at"] or r["undone_at"] or old:
            continue
        found.setdefault(r["group_id"], ChangeGroup(id=r["group_id"], changes=[])).changes.append(ChangeOut(**r))
    return list(found.values())


# --- routes -------------------------------------------------------------------------


@router.post("/replan", response_model=Replanned)
def run_replan(body: Now, db: SupabaseDep) -> Replanned:
    """Finds another place for what wasn't done or was pushed out, and saves it. Safe to call any time."""
    start, end = body.today - timedelta(days=DAYS), body.today + timedelta(days=DAYS)
    priorities, plans, days_off, events, tasks, history = parallel(
        lambda: _priorities(db),
        lambda: load_plans(db, start, end),
        lambda: load_days_off(db, start, end),
        lambda: load_occurrences(db, start, end),
        lambda: _tasks(db, start, end),
        lambda: _history(db),
    )
    auto = priorities is None or priorities["auto"]
    result, changed = Result(), False
    if auto and plans:
        if priorities is None:
            # The first run: whatever was missed before is left alone.
            priorities = {"ranking": list(DEFAULT_RANKING), "since": body.moment().isoformat()}
            db.rest(
                "POST", PRIORITIES, params={"on_conflict": "user_id"}, json={"since": priorities["since"]},
                prefer="resolution=ignore-duplicates,return=minimal",
            )
        days = [start + timedelta(days=n) for n in range(2 * DAYS + 1)]
        result = replan(
            Situation(
                today=body.today,
                now=body.now.hour * 60 + body.now.minute,
                plans=plans,
                days_off=days_off,
                events={d: [(a, b, o.title) for o in events for a, b in busy_intervals([o.span()], d)] for d in days},
                tasks=tasks,
                ranking=tuple(priorities["ranking"]),
                since=datetime.fromisoformat(priorities["since"]),
                past=[Past(r["key"], r["kind"], r["title"], date.fromisoformat(r["from_day"]), r["from_min"]) for r in history],
            )
        )
        if result.changes:
            changed = _save(db, result.changes)
            # Also when another tab was first: it shows what that one did.
            history = _history(db)
    return Replanned(
        auto=auto,
        changed=changed,
        groups=_groups(history, body.today),
        unplaced=[NoRoomOut(**u.__dict__) for u in result.unplaced],
    )


@router.post("/replan/{group_id}/undo", response_model=Undone)
def undo(group_id: UUID, db: SupabaseDep) -> Undone:
    """Puts a group of changes back; the automatic plan won't repeat them."""
    restored = db.rest("POST", "rpc/calendar_undo_replan", json={"p_group": str(group_id)})
    if restored is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "There is nothing to undo any more")
    return Undone(restored=restored)


@router.post("/replan/seen", status_code=status.HTTP_204_NO_CONTENT)
def mark_seen(db: SupabaseDep) -> Response:
    """Dismisses the changes shown so far."""
    db.rest("PATCH", CHANGES, params={"seen_at": "is.null"}, json={"seen_at": datetime.now(UTC).isoformat()}, prefer="return=minimal")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/priorities", response_model=Priorities)
def get_priorities(db: SupabaseDep) -> Priorities:
    return Priorities(**(_priorities(db) or {"ranking": list(DEFAULT_RANKING), "auto": True}))


@router.put("/priorities", response_model=Priorities)
def set_priorities(body: PrioritiesIn, db: SupabaseDep) -> Priorities:
    row: dict[str, Any] = {"ranking": body.ranking, "auto": body.auto}
    current = _priorities(db)
    if current is None or (body.auto and not current["auto"]):
        # Switched on now: what was missed while it was off stays as it is.
        row["since"] = body.moment().isoformat()
    else:
        row["since"] = current["since"]
    db.rest(
        "POST", PRIORITIES, params={"on_conflict": "user_id"}, json=row, prefer="resolution=merge-duplicates,return=minimal"
    )
    return Priorities(ranking=body.ranking, auto=body.auto)
