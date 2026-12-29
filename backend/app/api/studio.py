from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, HTTPException

from ..dependencies import Resources, ResourcesDep
from ..schemas.job import JobResponse
from ..schemas.studio import AnalysisRequest, RestorationRequest, SlicesRequest, StemsRequest, StudioInput, StudioRange
from ..services.studio_service import run_studio_job, studio_input
from .common import MISSING_RESOURCE, STALE_INPUT, ensure_project, queue_job

router = APIRouter(prefix="/projects/{project_id}", responses={**MISSING_RESOURCE, **STALE_INPUT})


def _start(
    resources: Resources, project_id: str, tasks: BackgroundTasks, payload: StudioInput, operation: str, engine: str,
) -> dict:
    db, storage = resources.database, resources.storage
    ensure_project(db, project_id)
    comparison = None
    try:
        item = studio_input(db, storage, project_id, payload.artifact_id)
        if isinstance(payload, StudioRange) and (duration := item.get("duration_ms")):
            if payload.start_ms >= duration or (payload.end_ms or duration) > duration:
                raise ValueError(f"选段超出素材时长 {duration} 毫秒")
        if isinstance(payload, AnalysisRequest) and payload.compare_artifact_id:
            other = studio_input(db, storage, project_id, payload.compare_artifact_id)
            comparison = storage.path_for_key(other["storage_key"])
            if other["source_artifact_id"]:
                expected_source = other["source_artifact_id"]
                if item["source_artifact_id"] and item["source_artifact_id"] != expected_source:
                    raise HTTPException(409, detail="比较音轨的源音频已变更，请刷新后重试")
                item = {**item, "source_artifact_id": expected_source}
    except LookupError as exc:
        raise HTTPException(404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, detail=str(exc)) from exc
    return queue_job(
        resources, tasks, project_id, operation, engine, run_studio_job, None, payload, item,
        operation=operation, source=storage.path_for_key(item["storage_key"]), comparison=comparison,
    )


@router.post("/analysis", response_model=JobResponse, status_code=202)
def analyze_audio(resources: ResourcesDep, project_id: str, payload: AnalysisRequest, tasks: BackgroundTasks) -> dict:
    return _start(resources, project_id, tasks, payload, "analysis", "audio-analysis")


@router.post("/restoration", response_model=JobResponse, status_code=202)
def restore_audio(resources: ResourcesDep, project_id: str, payload: RestorationRequest, tasks: BackgroundTasks) -> dict:
    engine = "voicefixer" if payload.super_resolution else "audio-restoration"
    return _start(resources, project_id, tasks, payload, "restoration", engine)


@router.post("/stems", response_model=JobResponse, status_code=202)
def separate_stems(resources: ResourcesDep, project_id: str, payload: StemsRequest, tasks: BackgroundTasks) -> dict:
    return _start(resources, project_id, tasks, payload, "stems", "studio-separator")


@router.post("/slices", response_model=JobResponse, status_code=202)
def slice_audio(resources: ResourcesDep, project_id: str, payload: SlicesRequest, tasks: BackgroundTasks) -> dict:
    return _start(resources, project_id, tasks, payload, "slicing", "silence-detector")
