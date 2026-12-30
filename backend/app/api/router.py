from __future__ import annotations

from fastapi import APIRouter

from . import (
    artifacts, batches, comparisons, conversion, edits, hotkeys, jobs, mixing, models,
    projects, realtime, script, separation, settings, studio, system, timeline, training, tts, versions,
)

router = APIRouter()
router.include_router(system.router)
router.include_router(settings.router)
router.include_router(realtime.router)
router.include_router(hotkeys.router)
router.include_router(models.router)
router.include_router(projects.router)
router.include_router(separation.router)
router.include_router(conversion.router)
router.include_router(comparisons.router)
router.include_router(edits.router)
router.include_router(versions.router)
router.include_router(batches.router)
router.include_router(timeline.router)
router.include_router(training.router)
router.include_router(script.router)
router.include_router(studio.router)
router.include_router(tts.router)
router.include_router(mixing.router)
router.include_router(jobs.router)
router.include_router(artifacts.router)
