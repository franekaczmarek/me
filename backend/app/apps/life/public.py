"""What other apps may do in Life: keep timeline entries they created in step with their own records."""

from dataclasses import dataclass
from datetime import date
from typing import Any
from uuid import UUID

from app.core.supabase import Supabase

TIMELINE_EVENTS = "timeline_events"


@dataclass(frozen=True)
class TimelineEntry:
    """A whole-day timeline entry: a single day, or a period when `end` is a later day."""

    title: str
    start: date
    end: date | None = None
    description: str | None = None

    def row(self) -> dict[str, Any]:
        period = self.end is not None and self.end != self.start
        return {
            "title": self.title,
            "description": self.description,
            "start_date": self.start.isoformat(),
            "start_precision": "day",
            "end_date": self.end.isoformat() if period and self.end else None,
            "end_precision": "day" if period else None,
        }


def save_timeline_entry(db: Supabase, entry: TimelineEntry, entry_id: UUID | None = None) -> str:
    """Updates the entry `entry_id`, or creates a new one when there is none (or it was deleted
    on the timeline). Returns the entry's id."""
    if entry_id:
        updated = db.rest("PATCH", TIMELINE_EVENTS, params={"id": f"eq.{entry_id}", "select": "id"}, json=entry.row())
        if updated:
            return str(entry_id)
    return str(db.rest("POST", TIMELINE_EVENTS, params={"select": "id"}, json=entry.row())[0]["id"])


def delete_timeline_entry(db: Supabase, entry_id: UUID) -> None:
    db.rest("DELETE", TIMELINE_EVENTS, params={"id": f"eq.{entry_id}"}, prefer="return=minimal")
