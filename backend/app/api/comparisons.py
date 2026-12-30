from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, HTTPException

from ..dependencies import ResourcesDep
from ..schemas.comparisons import ComparisonRequest
from ..schemas.job import JobResponse
from ..services.comparison_service import ComparisonInputChanged, comparison_tracks, run_comparison_job
from ..services.conversion_service import validate_conversion_settings
from .common import ensure_project, queue_job

router = APIRouter()


@router.post("/projects/{project_id}/comparisons", response_model=JobResponse, status_code=202)
def compare_voices(
    resources: ResourcesDep,
    project_id: str,
    payload: ComparisonRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    database = resources.database
    ensure_project(database, project_id)
    try:
        vocal, backing = comparison_tracks(database, resources.storage, project_id, payload)
        for variant in payload.variants:
            validate_conversion_settings(database, resources.storage, resources.models, project_id, variant.conversion)
    except ComparisonInputChanged as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return queue_job(
        resources, background_tasks, project_id, "voice_conversion", "comparison-preview",
        run_comparison_job, resources.models, payload, backing or vocal,
    )
