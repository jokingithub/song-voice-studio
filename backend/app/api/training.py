from __future__ import annotations

from collections.abc import Callable

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel

from ..dependencies import ResourcesDep
from ..schemas.job import JobResponse
from ..schemas.training import TrainingExportRequest, TrainingListenRequest, TrainingPrepareRequest, TrainingRunRequest
from ..services.training_service import (
    TrainingConflict,
    run_training_job,
    validate_checkpoint,
    validate_prepare,
    validate_run,
)
from .common import MISSING_RESOURCE, STALE_INPUT, ensure_project, queue_job

router = APIRouter(prefix="/projects/{project_id}/training", responses={**MISSING_RESOURCE, **STALE_INPUT})


def _submit(
    resources: ResourcesDep, background_tasks: BackgroundTasks, project_id: str,
    payload: BaseModel, engine: str, validate: Callable[..., dict],
) -> dict:
    ensure_project(resources.database, project_id)
    try:
        source = validate(resources.database, resources.storage, project_id, payload)
    except TrainingConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return queue_job(
        resources, background_tasks, project_id, "training", engine,
        run_training_job, resources.models.rvc, payload, source, downloads=resources.downloads,
    )


@router.post("/prepare", response_model=JobResponse, status_code=202)
def prepare(
    resources: ResourcesDep, background_tasks: BackgroundTasks, project_id: str, payload: TrainingPrepareRequest,
) -> dict:
    return _submit(resources, background_tasks, project_id, payload, "rvc-prepare", validate_prepare)


@router.post("/run", response_model=JobResponse, status_code=202)
def run(
    resources: ResourcesDep, background_tasks: BackgroundTasks, project_id: str, payload: TrainingRunRequest,
) -> dict:
    return _submit(resources, background_tasks, project_id, payload, "rvc-training", validate_run)


@router.post("/listen", response_model=JobResponse, status_code=202)
def listen(
    resources: ResourcesDep, background_tasks: BackgroundTasks, project_id: str, payload: TrainingListenRequest,
) -> dict:
    return _submit(resources, background_tasks, project_id, payload, "rvc-listen", validate_checkpoint)


@router.post("/export", response_model=JobResponse, status_code=202)
def export(
    resources: ResourcesDep, background_tasks: BackgroundTasks, project_id: str, payload: TrainingExportRequest,
) -> dict:
    return _submit(resources, background_tasks, project_id, payload, "rvc-export", validate_checkpoint)
