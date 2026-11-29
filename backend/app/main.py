from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import get_settings
from app.core.timing import timing_middleware
from app.apps import budget, life, tasks
from app.ecosystem import households
from app.routers import profile, users

settings = get_settings()

app = FastAPI(title=settings.app_name)

app.middleware("http")(timing_middleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(users.router)
app.include_router(profile.router)
app.include_router(households.router)
for app_package in (tasks, life, budget):
    for app_router in app_package.routers():
        app.include_router(app_router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
