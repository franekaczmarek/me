"""What other apps may do in Tasks: keep to-do reminders for their own records, and react to them.

A linked task carries `source_app` + `source_ref` (e.g. "budget" + a bill occurrence id), so the
app can find, update or remove it later. Events Tasks sends (see `app.ecosystem.events`):
- "task.completed" / "task.reopened" (db, task: the task row, incl. source_app/source_ref)
- "calendar.absences_changed" (db, start, end) when leave or sick days were added or removed
- "todo.feed_sync" (db, today) when the to-do list loads, so apps can top up their reminders.
"""

from dataclasses import dataclass
from datetime import date
from typing import Any
from uuid import UUID

from app.apps.tasks.calendar import absences
from app.apps.tasks.calendar.capacity import AbsenceKind
from app.core.supabase import Supabase

TASKS = "todo_tasks"


@dataclass(frozen=True)
class LinkedTask:
    title: str
    planned_date: date | None
    deadline: date | None = None
    notes: str = ""
    priority: str = "high"
    household_id: UUID | str | None = None
    assignee_id: UUID | str | None = None

    def row(self, source_app: str, ref: str) -> dict[str, Any]:
        return {
            "title": self.title[:200],
            "notes": self.notes[:5000],
            "planned_date": self.planned_date.isoformat() if self.planned_date else None,
            "planned_time": None,
            "deadline": self.deadline.isoformat() if self.deadline else None,
            "priority": self.priority,
            "household_id": str(self.household_id) if self.household_id else None,
            "assignee_id": str(self.assignee_id) if self.assignee_id and self.household_id else None,
            "source_app": source_app,
            "source_ref": ref,
        }


def upsert_linked_tasks(db: Supabase, source_app: str, tasks: dict[str, LinkedTask]) -> dict[str, str]:
    """Creates or updates the tasks for these refs in one request (keeping whether they are done).
    Returns ref → task id."""
    if not tasks:
        return {}
    rows = db.rest(
        "POST",
        TASKS,
        params={"on_conflict": "source_app,source_ref", "select": "id,source_ref"},
        json=[task.row(source_app, ref) for ref, task in tasks.items()],
        prefer="return=representation,resolution=merge-duplicates",
    )
    return {r["source_ref"]: r["id"] for r in rows}


def delete_linked_tasks(db: Supabase, source_app: str, refs: list[str]) -> None:
    """Removes the tasks of these refs that aren't done yet (done ones stay as history)."""
    if refs:
        db.rest(
            "DELETE",
            TASKS,
            params={"source_app": f"eq.{source_app}", "source_ref": f"in.({','.join(refs)})", "status": "neq.done"},
            prefer="return=minimal",
        )


def set_linked_task_done(db: Supabase, source_app: str, ref: str, done: bool, day: date | None = None) -> None:
    """Ticks a linked task off (on `day`) or reopens it; no events are sent for this change."""
    changes: dict[str, Any] = (
        {"status": "done", "completed_at": f"{(day or date.today()).isoformat()}T12:00:00+00:00"}
        if done
        else {"status": "open", "completed_at": None}
    )
    db.rest(
        "PATCH",
        TASKS,
        params={"source_app": f"eq.{source_app}", "source_ref": f"eq.{ref}", "status": "neq.missed"},
        json=changes,
        prefer="return=minimal",
    )


# --- absences -------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Absence:
    """Leave or sick days entered in the calendar (all days inclusive)."""

    id: str
    start: date
    end: date
    kind: AbsenceKind
    label: str


def read_absences(db: Supabase, start: date, end: date) -> list[Absence]:
    """Absences overlapping [start, end], first ones first."""
    return [
        Absence(r["id"], date.fromisoformat(r["start_date"]), date.fromisoformat(r["end_date"]), r["kind"], r["label"])
        for r in absences.read_rows(db, start, end)
    ]


def absence_kinds(found: list[Absence], start: date, end: date) -> dict[date, AbsenceKind]:
    """The kind of each day off in [start, end]; overlapping absences count once."""
    return absences.kind_by_day([absences.DayOff(a.start, a.end, a.label, a.kind) for a in found], start, end)


def add_absence(db: Supabase, start: date, end: date, kind: AbsenceKind, label: str = "") -> None:
    absences.add(db, start, end, kind, label)


def remove_absence(db: Supabase, absence_id: UUID) -> None:
    absences.remove(db, absence_id)
