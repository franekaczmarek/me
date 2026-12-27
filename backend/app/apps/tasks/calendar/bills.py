"""Bills and expected income of the Budget app on their due dates in the calendar."""

from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel

from app.apps.budget.public import read_bills
from app.apps.tasks.calendar.router import MAX_RANGE_DAYS
from app.core.supabase import SupabaseDep

router = APIRouter(prefix="/calendar", tags=["calendar"])


class CalendarBill(BaseModel):
    id: UUID
    name: str
    due_date: date
    #: Money as text: negative = a bill, positive = income.
    amount: str
    currency: str
    status: Literal["planned", "paid"]
    ledger_name: str
    shared: bool


@router.get("/bills", response_model=list[CalendarBill])
def list_bills(start: date, end: date, db: SupabaseDep) -> list[CalendarBill]:
    if end < start or (end - start).days > MAX_RANGE_DAYS:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Give a range of 0–{MAX_RANGE_DAYS} days")
    return [CalendarBill(**{**b.__dict__, "amount": f"{b.amount:.2f}"}) for b in read_bills(db, start, end)]
