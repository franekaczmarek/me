"""Days off of every kind: paid leave and holidays, sick leave, unpaid leave.

The one place that reads and writes them, for the calendar, To-do and (through `tasks/public.py`) Budget.
Every change sends "calendar.absences_changed" (db, start, end), so other apps can catch up.
"""

from collections.abc import Iterable
from datetime import date, timedelta
from typing import Any
from uuid import UUID

from app.apps.tasks.calendar.capacity import AbsenceKind, DayOff
from app.core.supabase import Supabase, one_or_404
from app.ecosystem.events import emit_safely

DAYS_OFF = "calendar_days_off"
DAY_OFF_COLUMNS = "id,start_date,end_date,label,kind"
CHANGED = "calendar.absences_changed"


def to_day_off(row: dict[str, Any]) -> DayOff:
    return DayOff(
        date.fromisoformat(row["start_date"]), date.fromisoformat(row["end_date"]), row["label"], row.get("kind", "day_off")
    )


def read_rows(db: Supabase, start: date, end: date) -> list[dict[str, Any]]:
    """Rows overlapping [start, end], first ones first."""
    return db.rest(
        "GET",
        DAYS_OFF,
        params={
            "select": DAY_OFF_COLUMNS,
            "start_date": f"lte.{end}",
            "end_date": f"gte.{start}",
            "order": "start_date.asc",
        },
    )


def load_days_off(db: Supabase, start: date, end: date) -> list[DayOff]:
    """Days off overlapping [start, end]."""
    return [to_day_off(r) for r in read_rows(db, start, end)]


def add(db: Supabase, start: date, end: date, kind: AbsenceKind, label: str = "") -> dict[str, Any]:
    body = {"start_date": start.isoformat(), "end_date": end.isoformat(), "label": label, "kind": kind}
    row = db.rest("POST", DAYS_OFF, params={"select": DAY_OFF_COLUMNS}, json=body)[0]
    emit_safely(CHANGED, db=db, start=start, end=end)
    return row


def remove(db: Supabase, day_off_id: UUID) -> None:
    rows = db.rest("DELETE", DAYS_OFF, params={"id": f"eq.{day_off_id}", "select": DAY_OFF_COLUMNS})
    gone = to_day_off(one_or_404(rows, "Day off"))
    emit_safely(CHANGED, db=db, start=gone.start, end=gone.end)


def cut_out(start: date, end: date, day: date) -> list[tuple[date, date]]:
    """What is left of [start, end] without `day` (0–2 ranges)."""
    one = timedelta(days=1)
    parts = [(start, min(end, day - one)), (max(start, day + one), end)]
    return [(a, b) for a, b in parts if a <= b]


def set_day(db: Supabase, day: date, kind: AbsenceKind | None, label: str = "") -> None:
    """Makes one day off (of `kind`) or a normal day again (None); longer absences keep their other days."""
    for row in read_rows(db, day, day):
        off = to_day_off(row)
        left = cut_out(off.start, off.end, day)
        # The new part goes in first: a failure half-way leaves a day too many, never a lost absence.
        for start, end in left[1:]:
            body = {"start_date": start.isoformat(), "end_date": end.isoformat(), "label": off.label, "kind": off.kind}
            db.rest("POST", DAYS_OFF, json=body, prefer="return=minimal")
        key = {"id": f"eq.{row['id']}"}
        if left:
            dates = {"start_date": left[0][0].isoformat(), "end_date": left[0][1].isoformat()}
            db.rest("PATCH", DAYS_OFF, params=key, json=dates, prefer="return=minimal")
        else:
            db.rest("DELETE", DAYS_OFF, params=key, prefer="return=minimal")
    if kind is not None:
        body = {"start_date": day.isoformat(), "end_date": day.isoformat(), "label": label, "kind": kind}
        db.rest("POST", DAYS_OFF, json=body, prefer="return=minimal")
    emit_safely(CHANGED, db=db, start=day, end=day)


def kind_by_day(days_off: Iterable[DayOff], start: date, end: date) -> dict[date, AbsenceKind]:
    """The kind of each day off in [start, end]; overlapping entries count once (sick, then unpaid, first)."""
    rank = {"sick": 0, "unpaid": 1, "day_off": 2}
    found: dict[date, AbsenceKind] = {}
    for off in days_off:
        day = max(off.start, start)
        while day <= min(off.end, end):
            if day not in found or rank[off.kind] < rank[found[day]]:
                found[day] = off.kind
            day += timedelta(days=1)
    return found
