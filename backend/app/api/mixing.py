from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, HTTPException

from ..audio.mixer import MIX_PRESETS
from ..core.database import Database
from ..dependencies import ResourcesDep
from ..schemas import JobResponse, MixPreviewRequest, MixRequest
from ..services.mixing_service import run_mixing_job
from .common import ensure_project, queue_job

router = APIRouter()


@router.get("/mix/presets")
def list_mix_presets() -> dict:
    return {
        "items": [
            {
                "id": "standard",
                "name": "标准",
                "description": "只按人声和音乐音量混合",
                "defaults": MIX_PRESETS["standard"],
            },
            {
                "id": "natural",
                "name": "自然融合",
                "description": "自动平衡音量，让音乐在人声出现时稍微退后",
                "defaults": MIX_PRESETS["natural"],
            },
            {
                "id": "clear",
                "name": "人声清楚",
                "description": "让人声更容易听清",
                "defaults": MIX_PRESETS["clear"],
            },
            {
                "id": "soft",
                "name": "柔和",
                "description": "让人声更柔和，保留更多音乐氛围",
                "defaults": MIX_PRESETS["soft"],
            },
        ],
        "controls": {
            "vocal_gain_db": {"min": -24, "max": 24, "step": 0.5},
            "instrumental_gain_db": {"min": -24, "max": 24, "step": 0.5},
            "clarity": {"min": 0, "max": 1, "step": 0.01},
            "naturalness": {"min": 0, "max": 1, "step": 0.01},
            "ducking_db": {"min": 0, "max": 12, "step": 0.5},
        },
    }


def _mix_inputs(database: Database, project_id: str, payload: MixRequest) -> tuple[dict, dict]:
    ensure_project(database, project_id)
    vocal_artifact = database.get_project_artifact(project_id, payload.vocal_artifact_id)
    if not vocal_artifact or vocal_artifact["kind"] not in {"vocals", "converted_vocal", "tts"}:
        raise HTTPException(status_code=400, detail="vocal_artifact_id 必须指向当前项目的人声产物")
    instrumental_artifact = database.get_project_artifact(project_id, payload.instrumental_artifact_id)
    if not instrumental_artifact or instrumental_artifact["kind"] != "instrumental":
        raise HTTPException(status_code=400, detail="instrumental_artifact_id 必须指向当前项目的伴奏产物")
    return vocal_artifact, instrumental_artifact


@router.post("/projects/{project_id}/mix", response_model=JobResponse, status_code=202)
def start_mixing(
    resources: ResourcesDep,
    project_id: str,
    payload: MixRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    _, instrumental_artifact = _mix_inputs(resources.database, project_id, payload)
    return queue_job(
        resources, background_tasks, project_id, "mixing", "audio-mixer",
        run_mixing_job, resources.mixer, payload, instrumental_artifact,
    )


@router.post("/projects/{project_id}/mix/preview", response_model=JobResponse, status_code=202)
def start_mix_preview(
    resources: ResourcesDep,
    project_id: str,
    payload: MixPreviewRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    vocal_artifact, instrumental_artifact = _mix_inputs(resources.database, project_id, payload)
    duration_ms = vocal_artifact.get("duration_ms")
    if duration_ms is not None and payload.segment_start_ms >= duration_ms:
        raise HTTPException(status_code=400, detail="试听起点超出人声文件时长")
    if duration_ms is not None and payload.segment_end_ms > duration_ms:
        raise HTTPException(status_code=400, detail="试听终点超出人声文件时长")

    return queue_job(
        resources, background_tasks, project_id, "mixing", "audio-mixer-preview",
        run_mixing_job, resources.mixer, payload, instrumental_artifact,
        artifact_kind="preview",
        segment_start_ms=payload.segment_start_ms,
        segment_end_ms=payload.segment_end_ms,
    )
