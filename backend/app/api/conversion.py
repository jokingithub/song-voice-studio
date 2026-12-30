from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, HTTPException

from ..dependencies import Resources, ResourcesDep
from ..engines.rvc.engine import RvcUnavailable
from ..schemas import ConversionPreviewRequest, ConversionRequest, JobResponse
from ..services.conversion_service import (
    run_conversion_job,
    run_conversion_preview_job,
    run_rvc_conversion_job,
    run_rvc_conversion_preview_job,
)
from .common import ensure_project, queue_job

router = APIRouter()


def _start_conversion(
    resources: Resources,
    project_id: str,
    payload: ConversionRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    db = resources.database
    ensure_project(db, project_id)
    preview = isinstance(payload, ConversionPreviewRequest)
    if preview and payload.instrumental_artifact_id:
        backing = db.get_project_artifact(project_id, payload.instrumental_artifact_id)
        if not backing or backing["kind"] != "instrumental":
            raise HTTPException(status_code=400, detail="请选择当前项目的伴奏音轨")

    vocal = db.get_project_artifact(project_id, payload.vocal_artifact_id)
    allowed = {"vocals", "tts"}
    if preview or payload.engine == "rvc":
        allowed.add("converted_vocal")
    if not vocal or vocal["kind"] not in allowed:
        detail = "vocal_artifact_id 必须指向当前项目的人声或 TTS 产物"
        if preview:
            detail = "vocal_artifact_id 必须指向当前项目的人声产物"
        raise HTTPException(status_code=400, detail=detail)

    try:
        if payload.engine == "rvc":
            engine = resources.models.rvc
            engine.validate_request(payload.voice_model_id, payload.index_model_id, payload.f0_method)
            handler = run_rvc_conversion_preview_job if preview else run_rvc_conversion_job
        else:
            if not payload.reference_artifact_id:
                action = "试听" if preview else "转换"
                raise HTTPException(status_code=400, detail=f"Seed-VC {action}需要 reference_artifact_id")
            reference = db.get_project_artifact(project_id, payload.reference_artifact_id)
            if not reference or reference["kind"] != "reference":
                raise HTTPException(status_code=400, detail="reference_artifact_id 必须指向当前项目的 reference 产物")
            engine = resources.models.seed_vc
            engine.resolve_model(payload.voice_model_id, payload.f0_condition)
            handler = run_conversion_preview_job if preview else run_conversion_job
    except (FileNotFoundError, RvcUnavailable) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    engine_name = f"{payload.engine}-preview" if preview else payload.engine
    return queue_job(
        resources, background_tasks, project_id, "voice_conversion", engine_name,
        handler, engine, payload, vocal,
    )


@router.post("/projects/{project_id}/conversion", response_model=JobResponse, status_code=202)
def start_conversion(
    resources: ResourcesDep,
    project_id: str,
    payload: ConversionRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    return _start_conversion(resources, project_id, payload, background_tasks)


@router.post("/projects/{project_id}/conversion/preview", response_model=JobResponse, status_code=202)
def start_conversion_preview(
    resources: ResourcesDep,
    project_id: str,
    payload: ConversionPreviewRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    return _start_conversion(resources, project_id, payload, background_tasks)
