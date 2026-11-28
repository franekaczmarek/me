"""Life app: the life timeline."""

from fastapi import APIRouter


def routers() -> list[APIRouter]:
    from app.apps.life.timeline import media
    from app.apps.life.timeline import router as timeline

    return [timeline.router, media.router]
