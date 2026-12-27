"""Tasks app: To-do, Calendar and Mail."""

from fastapi import APIRouter


def routers() -> list[APIRouter]:
    from app.apps.tasks.calendar import quick_add as calendar_quick_add
    from app.apps.tasks.calendar import router as calendar
    from app.apps.tasks.calendar import bills, plan_chat, plans, replanning, scheduling, suggest, summary
    from app.apps.tasks.mail import digest
    from app.apps.tasks.mail import router as mail
    from app.apps.tasks.todo import dailies, leaderboard, planner, routines
    from app.apps.tasks.todo import quick_add as todo_quick_add
    from app.apps.tasks.todo import router as todo

    return [
        todo.router,
        routines.router,
        dailies.router,
        leaderboard.router,
        planner.router,
        todo_quick_add.router,
        calendar.router,
        summary.router,
        bills.router,
        plans.router,
        scheduling.router,
        replanning.router,
        plan_chat.router,
        suggest.router,
        calendar_quick_add.router,
        mail.router,
        digest.router,
    ]
