"""Budget app: budgets (private and household), accounts, categories, transactions."""

from fastapi import APIRouter


def routers() -> list[APIRouter]:
    from app.apps.budget import categorize, imports, income_plan, investments, loans, plan, quick_add, recurring, router, settlements, transactions, year_plan

    recurring.register()  # reacts to To-do (reminders ticked off, the to-do list loading)
    income_plan.register()  # reacts to leave and sick days in the calendar
    return [router.router, transactions.router, recurring.router, plan.router, settlements.router, imports.router, categorize.router, loans.router, investments.router, quick_add.router, income_plan.router, year_plan.router]
