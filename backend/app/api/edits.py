from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, HTTPException

from ..dependencies import ResourcesDep
from ..schemas.edits import EditPreviewRequest
from ..schemas.job import JobResponse
from ..services.edit_service import EditConflict, run_edit_preview_job, validate_edit_preview
from .common import ensure_project, queue_job

router = APIRouter()


@router.post("/projects/{project_id}/edits/preview", response_model=JobResponse, status_code=202)
def preview_local_edit(
    resources: ResourcesDep,
    project_id: str,
    payload: EditPreviewRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    ensure_project(resources.database, project_id)
    try:
        vocal = validate_edit_preview(resources.database, resources.storage, resources.models, project_id, payload)
    except EditConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return queue_job(
        resources, background_tasks, project_id, "voice_conversion", "edit-preview",
        run_edit_preview_job, resources.models, payload, vocal,
    )
