"""The year plan of a budget: average monthly amounts per category and year-to-date tracking.

A category's plan is an average a month (any level; a top-level figure = its own plan + its
subcategories'). Year to date, the plan counts every month so far including the current one
(2 000 a month in February = 4 000), against actual money moved (net per category, split ones by their
parts). Income comes from the people's income plans: a private budget gets my spendable average and
pays my contributions to shared budgets; a shared budget gets its members' contributions (amounts only).
Without those, income categories' plans are the income.
"""

from datetime import date
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, Path, status
from pydantic import BaseModel

from app.apps.budget import income_plan
from app.apps.budget.income_plan import IncomePlan, today_or_now
from app.apps.budget.money import Money, to_money
from app.apps.budget.recurring import OCCURRENCES, TodayParam
from app.apps.budget.router import ACCOUNTS, CATEGORIES, LEDGERS, read_ledger
from app.apps.budget.schemas import ACCOUNT_COLUMNS, CATEGORY_COLUMNS, LEDGER_COLUMNS, CategoryKind, Ledger
from app.apps.budget.schedule import add_months
from app.core.supabase import Supabase, SupabaseDep, one_or_404, parallel
from app.ecosystem.households import rpc

router = APIRouter(prefix="/budget", tags=["budget"])

YEAR_PLANS = "budget_year_plans"
ZERO = Decimal("0.00")
Year = Annotated[int, Path(ge=2000, le=2100)]


class YearLine(BaseModel):
    category_id: UUID
    parent_id: UUID | None
    name: str
    kind: CategoryKind
    color: str
    #: This category's own plan a month (null = none).
    monthly: Money | None
    #: Own plan + subcategories' plans (top level); the own plan for a subcategory.
    planned: Money
    #: Net actual this month (with subcategories for a top level).
    month_actual: Money
    ytd_planned: Money
    ytd_actual: Money
    #: Positive = good: spending under plan (to spare) or income above it; negative = over / short.
    ytd_diff: Money
    #: Unpaid bills (or income still due) this month.
    upcoming: Money


class Person(BaseModel):
    user_id: UUID
    name: str
    color: str
    is_me: bool
    percent: Decimal
    monthly: Money


class YearIncome(BaseModel):
    #: Planned income a month.
    monthly: Money
    #: "income_plan" (my average), "contributions" (members) or "categories" (income categories' plans).
    source: str
    ytd_planned: Money
    ytd_actual: Money
    #: Shared budget: who gives what.
    people: list[Person]
    #: Private budget: what I give shared budgets a month (planned spending here).
    household: Money
    #: Private budget: pay frozen for later months right now.
    frozen: Money


class YearTotals(BaseModel):
    income: Money
    household: Money
    spending: Money
    #: income − household − spending, a month.
    savings: Money
    ytd_income_planned: Money
    ytd_income_actual: Money
    ytd_spending_planned: Money
    ytd_spending_actual: Money
    ytd_savings_planned: Money
    #: Actual income − spending − household (as planned) − frozen pay.
    ytd_savings_actual: Money


class YearPlan(BaseModel):
    year: int
    ledger_id: UUID
    shared: bool
    #: Months counted so far (0 before the year, 12 after it; the current month counts).
    months_elapsed: int
    lines: list[YearLine]
    uncategorized_ytd_spending: Money
    uncategorized_ytd_income: Money
    income: YearIncome
    totals: YearTotals


class PlanAmount(BaseModel):
    #: Average a month; null removes the plan.
    monthly: Money | None


class Suggestion(BaseModel):
    category_id: UUID
    name: str
    #: Bills of the year / 12.
    monthly: Money
    #: The bills and loans it comes from.
    sources: list[str]


class AccountBalance(BaseModel):
    name: str
    kind: str
    balance: Money


class BudgetSide(BaseModel):
    ledger_id: UUID
    name: str
    shared: bool
    totals: YearTotals
    accounts: list[AccountBalance]
    savings_balance: Money
    other_balance: Money


# --- pure ----------------------------------------------------------------------------------------


def months_elapsed(year: int, today: date) -> int:
    if today.year < year:
        return 0
    if today.year > year:
        return 12
    return today.month


def net_of(kind: str, income: Decimal, spending: Decimal) -> Decimal:
    return max(income - spending if kind == "income" else spending - income, ZERO)


def build_year(
    year: int,
    today: date,
    ledger: Ledger,
    categories: list[dict[str, Any]],
    plans: list[dict[str, Any]],
    ytd: list[dict[str, Any]],
    month: list[dict[str, Any]],
    upcoming: list[dict[str, Any]],
    *,
    my_plan: IncomePlan | None = None,
    people: list[Person] | None = None,
) -> YearPlan:
    elapsed = months_elapsed(year, today)
    by_id = {c["id"]: c for c in categories}
    planned = {p["category_id"]: to_money(p["monthly"]) for p in plans}
    ytd_moves = {t["category_id"]: (to_money(t["income"]), to_money(t["spending"])) for t in ytd}
    month_moves = {t["category_id"]: (to_money(t["income"]), to_money(t["spending"])) for t in month}
    due: dict[str, Decimal] = {}
    for o in upcoming:
        if o["category_id"]:
            due[o["category_id"]] = due.get(o["category_id"], ZERO) + abs(to_money(o["amount"]))

    def own(cid: str, moves: dict[Any, tuple[Decimal, Decimal]]) -> Decimal:
        income, spending = moves.get(cid, (ZERO, ZERO))
        return net_of(by_id[cid]["kind"], income, spending)

    children: dict[str, list[str]] = {}
    for c in categories:
        if c["parent_id"]:
            children.setdefault(c["parent_id"], []).append(c["id"])

    def family(cid: str) -> list[str]:
        return [cid, *children.get(cid, [])]

    lines: list[YearLine] = []
    tops = sorted((c for c in categories if c["parent_id"] is None), key=lambda c: (c["kind"] != "expense", c["position"], c["name"].lower()))
    for top in tops:
        group = [top] + sorted((by_id[i] for i in children.get(top["id"], [])), key=lambda c: (c["position"], c["name"].lower()))
        for c in group:
            ids = family(c["id"]) if c is top else [c["id"]]
            plan = sum((planned.get(i, ZERO) for i in ids), ZERO)
            ytd_actual = sum((own(i, ytd_moves) for i in ids), ZERO)
            month_actual = sum((own(i, month_moves) for i in ids), ZERO)
            upcoming_sum = sum((due.get(i, ZERO) for i in ids), ZERO)
            used = c["id"] in planned or ytd_actual > 0 or upcoming_sum > 0 or any(i in planned for i in ids)
            if c["archived"] and not used:
                continue
            ytd_planned = plan * elapsed
            diff = ytd_actual - ytd_planned if c["kind"] == "income" else ytd_planned - ytd_actual
            lines.append(
                YearLine(
                    category_id=c["id"], parent_id=c["parent_id"], name=c["name"], kind=c["kind"], color=c["color"],
                    monthly=planned.get(c["id"]), planned=plan, month_actual=month_actual, ytd_planned=ytd_planned,
                    ytd_actual=ytd_actual, ytd_diff=diff, upcoming=upcoming_sum,
                )
            )

    loose_income, loose_spending = ytd_moves.get(None, (ZERO, ZERO))
    top_lines = [line for line in lines if line.parent_id is None]
    category_income = sum((line.planned for line in top_lines if line.kind == "income"), ZERO)
    spending = sum((line.planned for line in top_lines if line.kind == "expense"), ZERO)
    ytd_income_actual = sum((line.ytd_actual for line in top_lines if line.kind == "income"), ZERO) + loose_income
    ytd_spending_actual = sum((line.ytd_actual for line in top_lines if line.kind == "expense"), ZERO) + loose_spending

    household = frozen = ZERO
    people = people or []
    if my_plan is not None and my_plan.exists:
        household = sum((c.monthly for c in my_plan.contributions), ZERO)
        income, source = my_plan.average, "income_plan"
        done = [m for m in my_plan.months if m.month <= elapsed]
        frozen = done[-1].buffer if done else ZERO
    elif people:
        income, source = sum((p.monthly for p in people), ZERO), "contributions"
    else:
        income, source = category_income, "categories"

    savings = income - household - spending
    return YearPlan(
        year=year,
        ledger_id=ledger.id,
        shared=ledger.shared,
        months_elapsed=elapsed,
        lines=lines,
        uncategorized_ytd_spending=loose_spending,
        uncategorized_ytd_income=loose_income,
        income=YearIncome(
            monthly=income, source=source, ytd_planned=income * elapsed, ytd_actual=ytd_income_actual, people=people,
            household=household, frozen=frozen,
        ),
        totals=YearTotals(
            income=income,
            household=household,
            spending=spending,
            savings=savings,
            ytd_income_planned=income * elapsed,
            ytd_income_actual=ytd_income_actual,
            ytd_spending_planned=spending * elapsed,
            ytd_spending_actual=ytd_spending_actual,
            ytd_savings_planned=savings * elapsed,
            ytd_savings_actual=ytd_income_actual - ytd_spending_actual - household * elapsed - frozen,
        ),
    )


def suggestions(categories: list[dict[str, Any]], occurrences: list[dict[str, Any]]) -> list[Suggestion]:
    """Bills of the year per category, as an average a month."""
    by_id = {c["id"]: c for c in categories}
    sums: dict[str, Decimal] = {}
    sources: dict[str, list[str]] = {}
    for o in occurrences:
        recurring = o.get("recurring") or {}
        cid = recurring.get("category_id")
        if not cid or cid not in by_id or by_id[cid]["kind"] != "expense" or to_money(o["amount"]) >= 0:
            continue
        sums[cid] = sums.get(cid, ZERO) + abs(to_money(o["amount"]))
        name = recurring.get("name") or ""
        if name and name not in sources.setdefault(cid, []):
            sources[cid].append(name)
    out = [
        Suggestion(category_id=cid, name=by_id[cid]["name"], monthly=(total / 12).quantize(Decimal("0.01")), sources=sources.get(cid, []))
        for cid, total in sums.items()
    ]
    return sorted(out, key=lambda s: (-s.monthly, s.name.lower()))


# --- database ------------------------------------------------------------------------------------


def people_of_budget(members: list[dict[str, Any]], contributions: list[dict[str, Any]], me: str) -> list[Person]:
    given = {c["user_id"]: c for c in contributions}
    out = []
    for m in members:
        c = given.get(m["user_id"])
        if c is None:
            continue
        name = m.get("display_name") or (m.get("email") or "").split("@")[0]
        out.append(Person(user_id=m["user_id"], name=name, color=m.get("color") or "#56a8f5", is_me=m["user_id"] == me,
                          percent=Decimal(str(c["percent"])), monthly=to_money(c["monthly"])))
    return out


def read_year(db: Supabase, ledger: Ledger, year: int, today: date) -> YearPlan:
    elapsed = months_elapsed(year, today)
    start = date(year, 1, 1)
    this_month = date(today.year, today.month, 1)
    in_year = today.year == year
    lid = str(ledger.id)
    nothing: list[dict[str, Any]] = []
    categories, plans, ytd, month, upcoming, side = parallel(
        lambda: db.rest("GET", CATEGORIES, params={"ledger_id": f"eq.{lid}", "select": CATEGORY_COLUMNS}),
        lambda: db.rest("GET", YEAR_PLANS, params={"ledger_id": f"eq.{lid}", "year": f"eq.{year}", "select": "category_id,monthly"}),
        lambda: rpc(db, "budget_category_totals_detail", p_ledger=lid, p_from=str(start), p_to=str(add_months(start, elapsed))) if elapsed else nothing,
        lambda: rpc(db, "budget_category_totals_detail", p_ledger=lid, p_from=str(this_month), p_to=str(add_months(this_month, 1)))
        if in_year
        else nothing,
        lambda: db.rest(
            "GET",
            OCCURRENCES,
            params={
                "ledger_id": f"eq.{lid}", "status": "eq.planned",
                "and": f"(due_date.gte.{this_month},due_date.lt.{add_months(this_month, 1)})",
                "select": "amount,recurring:budget_recurring(category_id)",
            },
        )
        if in_year
        else nothing,
        lambda: income_side(db, ledger, year, today),
    )
    flat = [{"amount": o["amount"], "category_id": (o.get("recurring") or {}).get("category_id")} for o in upcoming]
    my_plan, people = side
    return build_year(year, today, ledger, categories, plans, ytd, month, flat, my_plan=my_plan, people=people)


def income_side(db: Supabase, ledger: Ledger, year: int, today: date) -> tuple[IncomePlan | None, list[Person]]:
    if ledger.shared:
        members, contributions = parallel(
            lambda: rpc(db, "household_member_list"),
            lambda: db.rest(
                "GET", income_plan.CONTRIBUTIONS, params={"ledger_id": f"eq.{ledger.id}", "year": f"eq.{year}", "select": "user_id,percent,monthly"}
            ),
        )
        return None, people_of_budget(members, contributions, db.user_id)
    mine = income_plan.private_ledger(db)
    if mine is None or mine["id"] != str(ledger.id):
        return None, []
    return income_plan.load(db, year, today), []


def check_category(db: Supabase, ledger_id: UUID, category_id: UUID) -> None:
    one_or_404(db.rest("GET", CATEGORIES, params={"id": f"eq.{category_id}", "ledger_id": f"eq.{ledger_id}", "select": "id"}), "Category")


# --- routes --------------------------------------------------------------------------------------


@router.get("/ledgers/{ledger_id}/years/{year}", response_model=YearPlan)
def get_year(ledger_id: UUID, year: Year, db: SupabaseDep, today: TodayParam = None) -> YearPlan:
    return read_year(db, read_ledger(db, ledger_id), year, today_or_now(today))


@router.put("/ledgers/{ledger_id}/years/{year}/plan/{category_id}", response_model=YearPlan)
def set_year_plan(ledger_id: UUID, year: Year, category_id: UUID, body: PlanAmount, db: SupabaseDep, today: TodayParam = None) -> YearPlan:
    if body.monthly is not None and body.monthly < 0:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "A plan is a positive amount")
    ledger, _ = parallel(lambda: read_ledger(db, ledger_id), lambda: check_category(db, ledger_id, category_id))
    key = {"ledger_id": f"eq.{ledger_id}", "year": f"eq.{year}", "category_id": f"eq.{category_id}"}
    if body.monthly is None:
        db.rest("DELETE", YEAR_PLANS, params=key, prefer="return=minimal")
    else:
        db.rest(
            "POST",
            YEAR_PLANS,
            params={"on_conflict": "ledger_id,year,category_id"},
            json={"ledger_id": str(ledger_id), "year": year, "category_id": str(category_id), "monthly": f"{body.monthly:.2f}"},
            prefer="return=minimal,resolution=merge-duplicates",
        )
    return read_year(db, ledger, year, today_or_now(today))


@router.post("/ledgers/{ledger_id}/years/{year}/copy-from/{source}", response_model=YearPlan)
def copy_year(ledger_id: UUID, year: Year, source: Year, db: SupabaseDep, today: TodayParam = None) -> YearPlan:
    """Copies another year's plan, keeping anything already planned in this one."""
    ledger, previous = parallel(
        lambda: read_ledger(db, ledger_id),
        lambda: db.rest("GET", YEAR_PLANS, params={"ledger_id": f"eq.{ledger_id}", "year": f"eq.{source}", "select": "category_id,monthly"}),
    )
    if not previous:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"{source} has no plan to copy")
    db.rest(
        "POST",
        YEAR_PLANS,
        params={"on_conflict": "ledger_id,year,category_id"},
        json=[{"ledger_id": str(ledger_id), "year": year, **p} for p in previous],
        prefer="return=minimal,resolution=ignore-duplicates",
    )
    return read_year(db, ledger, year, today_or_now(today))


@router.get("/ledgers/{ledger_id}/years/{year}/suggest", response_model=list[Suggestion])
def suggest(ledger_id: UUID, year: Year, db: SupabaseDep) -> list[Suggestion]:
    """Plans from the year's bills and loan installments (nothing is saved)."""
    _, categories, occurrences = parallel(
        lambda: read_ledger(db, ledger_id),
        lambda: db.rest("GET", CATEGORIES, params={"ledger_id": f"eq.{ledger_id}", "select": CATEGORY_COLUMNS}),
        lambda: db.rest(
            "GET",
            OCCURRENCES,
            params={
                "ledger_id": f"eq.{ledger_id}", "status": "neq.skipped", "and": f"(due_date.gte.{year}-01-01,due_date.lt.{year + 1}-01-01)",
                "select": "amount,recurring:budget_recurring(category_id,name)",
            },
        ),
    )
    return suggestions(categories, occurrences)


@router.get("/years/{year}/both", response_model=list[BudgetSide])
def both_budgets(year: Year, db: SupabaseDep, today: TodayParam = None) -> list[BudgetSide]:
    """Each of my budgets side by side: the year's figures and account balances."""
    day = today_or_now(today)
    ledgers = sorted((Ledger(**r) for r in db.rest("GET", LEDGERS, params={"select": LEDGER_COLUMNS, "order": "created_at.asc"})),
                     key=lambda ledger: ledger.shared)

    def side(ledger: Ledger) -> BudgetSide:
        plan, accounts, balances = parallel(
            lambda: read_year(db, ledger, year, day),
            lambda: db.rest("GET", ACCOUNTS, params={"ledger_id": f"eq.{ledger.id}", "archived": "eq.false", "select": ACCOUNT_COLUMNS,
                                                     "order": "position,name"}),
            lambda: rpc(db, "budget_account_balances", p_ledger=str(ledger.id)),
        )
        by_id = {str(b["account_id"]): b["balance"] for b in balances}
        rows = [AccountBalance(name=a["name"], kind=a["kind"], balance=to_money(by_id.get(a["id"], a["opening_balance"]))) for a in accounts]
        saved = sum((a.balance for a in rows if a.kind == "savings"), ZERO)
        return BudgetSide(ledger_id=ledger.id, name=ledger.name, shared=ledger.shared, totals=plan.totals, accounts=rows,
                          savings_balance=saved, other_balance=sum((a.balance for a in rows), ZERO) - saved)

    # One budget after another: each already runs its reads in parallel (nesting deeper could tie up the pool).
    return [side(ledger) for ledger in ledgers]


