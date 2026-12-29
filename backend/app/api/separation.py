from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, HTTPException

from ..dependencies import ResourcesDep
from ..schemas import JobResponse, SeparationRequest
from ..services.separation_service import run_separation_job
from .common import ensure_project, queue_job

router = APIRouter()


@router.post("/projects/{project_id}/separation", response_model=JobResponse, status_code=202)
def start_separation(
    resources: ResourcesDep,
    project_id: str,
    payload: SeparationRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    ensure_project(resources.database, project_id)
    source = resources.database.get_source_artifact(project_id)
    if not source:
        raise HTTPException(status_code=409, detail="Upload source audio before starting separation")
    try:
        resources.models.separator.resolve_model(payload.model_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return queue_job(
        resources, background_tasks, project_id, "separation", "audio-separator",
        run_separation_job, resources.models.separator, payload, source,
    )
