"""Budget app: budgets (private and household), accounts, categories, transactions."""

from fastapi import APIRouter


def routers() -> list[APIRouter]:
    from app.apps.budget import router, transactions

    return [router.router, transactions.router]
