"""Budget app: budgets (private and household), accounts, categories, transactions."""

from fastapi import APIRouter


def routers() -> list[APIRouter]:
    from app.apps.budget import categorize, imports, investments, loans, plan, quick_add, recurring, router, settlements, transactions

    recurring.register()  # reacts to To-do (reminders ticked off, the to-do list loading)
    return [router.router, transactions.router, recurring.router, plan.router, settlements.router, imports.router, categorize.router, loans.router, investments.router, quick_add.router]
