from __future__ import annotations

from fastapi import APIRouter

from . import artifacts, conversion, jobs, mixing, models, projects, realtime, separation, settings, system, tts

router = APIRouter()
router.include_router(system.router)
router.include_router(settings.router)
router.include_router(realtime.router)
router.include_router(models.router)
router.include_router(projects.router)
router.include_router(separation.router)
router.include_router(conversion.router)
router.include_router(tts.router)
router.include_router(mixing.router)
router.include_router(jobs.router)
router.include_router(artifacts.router)
