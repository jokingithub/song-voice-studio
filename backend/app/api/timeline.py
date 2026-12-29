from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from fastapi import APIRouter, BackgroundTasks, HTTPException

from ..core.timeline import TimelineConflict, load_timeline, undo_timeline
from ..dependencies import ResourcesDep
from ..schemas.job import JobResponse
from ..schemas.timeline import Timeline, TimelineRender, TimelineRevision
from ..services.timeline_service import prepare_render, run_timeline_job, update_timeline
from .common import MISSING_RESOURCE, STALE_INPUT, queue_job


router = APIRouter(prefix="/projects/{project_id}/timeline", responses=MISSING_RESOURCE)


@contextmanager
def _timeline_errors() -> Iterator[None]:
    try:
        yield
    except TimelineConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("", response_model=Timeline)
def get_timeline(resources: ResourcesDep, project_id: str) -> dict:
    with _timeline_errors():
        return load_timeline(resources.database, project_id).state()


@router.put("", response_model=Timeline, responses=STALE_INPUT)
def put_timeline(resources: ResourcesDep, project_id: str, payload: Timeline) -> dict:
    with _timeline_errors():
        return update_timeline(resources.database, resources.storage, project_id, payload)


@router.post("/undo", response_model=Timeline, responses=STALE_INPUT)
def undo_timeline_change(resources: ResourcesDep, project_id: str, payload: TimelineRevision) -> dict:
    with _timeline_errors():
        return undo_timeline(resources.database, project_id, payload.revision)


@router.post("/render", response_model=JobResponse, status_code=202, responses=STALE_INPUT)
def render_timeline(
    resources: ResourcesDep, project_id: str, payload: TimelineRender, background_tasks: BackgroundTasks,
) -> dict:
    with _timeline_errors():
        plan = prepare_render(resources.database, resources.storage, resources.models, project_id, payload)
        return queue_job(
            resources, background_tasks, project_id, "timeline", "timeline-audition" if payload.preview else "timeline",
            run_timeline_job, resources.models, payload, {"source_artifact_id": plan.source_id}, plan=plan,
        )
