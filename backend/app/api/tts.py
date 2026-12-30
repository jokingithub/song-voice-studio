from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, HTTPException

from ..core.hardware import query_gpu_telemetry
from ..dependencies import ResourcesDep
from ..schemas import JobResponse, TtsRequest
from ..services.tts_service import run_tts_job
from .common import ensure_project, queue_job

router = APIRouter()


@router.get("/tts/capabilities")
def get_tts_capabilities(resources: ResourcesDep) -> dict:
    gpu = query_gpu_telemetry()
    return resources.models.tts.capabilities(gpu_available=bool(gpu["available"]))


@router.post("/projects/{project_id}/tts", response_model=JobResponse, status_code=202)
def start_tts(
    resources: ResourcesDep,
    project_id: str,
    payload: TtsRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    ensure_project(resources.database, project_id)
    try:
        resources.models.tts.resolve_model(payload.model_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    prompt_artifact = resources.database.get_project_artifact(project_id, payload.prompt_artifact_id or "")
    if not prompt_artifact or prompt_artifact["kind"] not in {"reference", "source"}:
        raise HTTPException(status_code=400, detail="prompt_artifact_id 必须指向当前项目的 reference 或 source 音频产物")
    if prompt_artifact.get("duration_ms") and prompt_artifact["duration_ms"] > 30000:
        raise HTTPException(status_code=400, detail="CosyVoice 参考音频不能超过 30 秒")
    prompt_path = resources.storage.path_for_key(prompt_artifact["storage_key"])
    if not prompt_path.is_file():
        raise HTTPException(status_code=400, detail="TTS prompt 音频文件不存在")

    return queue_job(
        resources, background_tasks, project_id, "tts", "cosyvoice",
        run_tts_job, resources.models.tts, payload, prompt_artifact,
    )
