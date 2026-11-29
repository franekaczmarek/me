"""Monthly plan vs actual, per top-level category, and the income/spending trend.

Actual figures come from SQL (`budget_category_totals`: actual transactions without transfers, split
ones by their parts, rolled up to top-level categories). A category's actual is net: refunds lower
spending. Unpaid bills and income still due this month (recurring occurrences) show as "upcoming".
"""

from datetime import date
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, Path, Query, status
from pydantic import BaseModel

from app.apps.budget.money import Money, to_money
from app.apps.budget.router import CATEGORIES, read_ledger
from app.apps.budget.schemas import CATEGORY_COLUMNS, CategoryKind
from app.apps.budget.schedule import add_months
from app.core.supabase import Supabase, SupabaseDep, one_or_404, parallel
from app.ecosystem.households import rpc

router = APIRouter(prefix="/budget", tags=["budget"])

PLANS = "budget_month_plans"
OCCURRENCES = "budget_recurring_occurrences"
ZERO = Decimal("0.00")
MonthText = Annotated[str, Path(pattern=r"^\d{4}-(0[1-9]|1[0-2])$", description="YYYY-MM")]


class PlanLine(BaseModel):
    category_id: UUID
    name: str
    kind: CategoryKind
    color: str
    #: The limit (spending) or expected amount (income); null = not planned.
    planned: Money | None
    #: Net amount so far this month (positive).
    actual: Money
    #: Unpaid recurring bills (or income not yet received) due this month.
    upcoming: Money


class MonthTotals(BaseModel):
    income_planned: Money
    income_actual: Money
    income_upcoming: Money
    spending_planned: Money
    spending_actual: Money
    spending_upcoming: Money


class MonthSummary(BaseModel):
    month: str
    lines: list[PlanLine]
    #: Money in/out without a category.
    uncategorized_income: Money
    uncategorized_spending: Money
    totals: MonthTotals


class PlanAmount(BaseModel):
    #: Null removes the plan for this category and month.
    amount: Money | None


class TrendPoint(BaseModel):
    month: str
    income: Money
    spending: Money


def month_start(text: str) -> date:
    return date(int(text[:4]), int(text[5:7]), 1)


def month_text(day: date) -> str:
    return f"{day.year:04d}-{day.month:02d}"


def build_summary(
    month: str,
    categories: list[dict[str, Any]],
    plans: list[dict[str, Any]],
    totals: list[dict[str, Any]],
    upcoming: list[dict[str, Any]],
) -> MonthSummary:
    """Pure: one line per top-level category that is active, planned or used this month."""
    top = {c["id"]: c for c in categories if c["parent_id"] is None}
    parent_of = {c["id"]: c["parent_id"] or c["id"] for c in categories}
    planned = {p["category_id"]: to_money(p["amount"]) for p in plans}
    moved = {t["category_id"]: (to_money(t["income"]), to_money(t["spending"])) for t in totals}
    due: dict[str | None, Decimal] = {}
    for o in upcoming:
        key = parent_of.get(o["category_id"]) if o["category_id"] else None
        due[key] = due.get(key, ZERO) + abs(to_money(o["amount"]))

    lines = []
    for cid, c in top.items():
        income, spending = moved.get(cid, (ZERO, ZERO))
        actual = income - spending if c["kind"] == "income" else spending - income
        if c["archived"] and cid not in planned and actual == 0 and cid not in due:
            continue
        lines.append(
            PlanLine(category_id=cid, name=c["name"], kind=c["kind"], color=c["color"], planned=planned.get(cid),
                     actual=max(actual, ZERO), upcoming=due.get(cid, ZERO))
        )
    lines.sort(key=lambda line: (line.kind != "expense", top[str(line.category_id)]["position"], line.name.lower()))

    loose_income, loose_spending = moved.get(None, (ZERO, ZERO))

    def total(kind: str, field: str) -> Decimal:
        return sum((getattr(line, field) or ZERO for line in lines if line.kind == kind), ZERO)

    # Bills without a category count as spending; income without one as income.
    loose_due = due.get(None, ZERO)
    loose_due_income = sum((abs(to_money(o["amount"])) for o in upcoming if not o["category_id"] and to_money(o["amount"]) > 0), ZERO)
    return MonthSummary(
        month=month,
        lines=lines,
        uncategorized_income=loose_income,
        uncategorized_spending=loose_spending,
        totals=MonthTotals(
            income_planned=total("income", "planned"),
            income_actual=total("income", "actual") + loose_income,
            income_upcoming=total("income", "upcoming") + loose_due_income,
            spending_planned=total("expense", "planned"),
            spending_actual=total("expense", "actual") + loose_spending,
            spending_upcoming=total("expense", "upcoming") + loose_due - loose_due_income,
        ),
    )


def read_summary(db: Supabase, ledger_id: UUID, month: str) -> MonthSummary:
    start = month_start(month)
    end = add_months(start, 1)
    _, categories, plans, totals, upcoming = parallel(
        lambda: read_ledger(db, ledger_id),
        lambda: db.rest("GET", CATEGORIES, params={"ledger_id": f"eq.{ledger_id}", "select": CATEGORY_COLUMNS}),
        lambda: db.rest("GET", PLANS, params={"ledger_id": f"eq.{ledger_id}", "month": f"eq.{start}", "select": "category_id,amount"}),
        lambda: rpc(db, "budget_category_totals", p_ledger=str(ledger_id), p_from=str(start), p_to=str(end)),
        lambda: db.rest(
            "GET",
            OCCURRENCES,
            params={
                "ledger_id": f"eq.{ledger_id}", "status": "eq.planned", "and": f"(due_date.gte.{start},due_date.lt.{end})",
                "select": "amount,recurring:budget_recurring(category_id)",
            },
        ),
    )
    flat = [{"amount": o["amount"], "category_id": (o.get("recurring") or {}).get("category_id")} for o in upcoming]
    return build_summary(month, categories, plans, totals, flat)


@router.get("/ledgers/{ledger_id}/months/{month}", response_model=MonthSummary)
def month_summary(ledger_id: UUID, month: MonthText, db: SupabaseDep) -> MonthSummary:
    return read_summary(db, ledger_id, month)


@router.put("/ledgers/{ledger_id}/months/{month}/plan/{category_id}", response_model=MonthSummary)
def set_plan(ledger_id: UUID, month: MonthText, category_id: UUID, body: PlanAmount, db: SupabaseDep) -> MonthSummary:
    """Plans a top-level category for a month (or removes the plan with null)."""
    category = one_or_404(
        db.rest("GET", CATEGORIES, params={"id": f"eq.{category_id}", "ledger_id": f"eq.{ledger_id}", "select": "parent_id"}),
        "Category",
    )
    if category["parent_id"] is not None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Plan top-level categories (subcategories count toward them)")
    if body.amount is not None and body.amount < 0:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "A plan is a positive amount")
    key = {"ledger_id": f"eq.{ledger_id}", "month": f"eq.{month_start(month)}", "category_id": f"eq.{category_id}"}
    if body.amount is None:
        db.rest("DELETE", PLANS, params=key, prefer="return=minimal")
    else:
        db.rest(
            "POST",
            PLANS,
            params={"on_conflict": "ledger_id,month,category_id"},
            json={"ledger_id": str(ledger_id), "month": str(month_start(month)), "category_id": str(category_id), "amount": f"{body.amount:.2f}"},
            prefer="return=minimal,resolution=merge-duplicates",
        )
    return read_summary(db, ledger_id, month)


@router.post("/ledgers/{ledger_id}/months/{month}/copy-previous", response_model=MonthSummary)
def copy_previous(ledger_id: UUID, month: MonthText, db: SupabaseDep) -> MonthSummary:
    """Copies last month's plan into this one, keeping anything already planned here."""
    start = month_start(month)
    previous = db.rest(
        "GET", PLANS, params={"ledger_id": f"eq.{ledger_id}", "month": f"eq.{add_months(start, -1)}", "select": "category_id,amount"}
    )
    if not previous:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Last month has no plan to copy")
    db.rest(
        "POST",
        PLANS,
        params={"on_conflict": "ledger_id,month,category_id"},
        json=[{"ledger_id": str(ledger_id), "month": str(start), **p} for p in previous],
        prefer="return=minimal,resolution=ignore-duplicates",
    )
    return read_summary(db, ledger_id, month)


@router.get("/ledgers/{ledger_id}/trend", response_model=list[TrendPoint])
def trend(
    ledger_id: UUID,
    db: SupabaseDep,
    end: Annotated[str, Query(pattern=r"^\d{4}-(0[1-9]|1[0-2])$", description="Last month, YYYY-MM")],
    months: Annotated[int, Query(ge=1, le=36)] = 12,
) -> list[TrendPoint]:
    """Income and spending per month, oldest first; months without money moving are zeros."""
    last = month_start(end)
    first = add_months(last, -(months - 1))
    _, rows = parallel(
        lambda: read_ledger(db, ledger_id),
        lambda: rpc(db, "budget_monthly_totals", p_ledger=str(ledger_id), p_from=str(first), p_to=str(add_months(last, 1))),
    )
    by_month = {r["month"][:7]: r for r in rows}
    points = []
    for n in range(months):
        key = month_text(add_months(first, n))
        row = by_month.get(key, {"income": 0, "spending": 0})
        points.append(TrendPoint(month=key, income=row["income"], spending=row["spending"]))
    return points

