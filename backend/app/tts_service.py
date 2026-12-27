from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from .db import Database, utc_now
from .schemas import TtsRequest
from .storage import Storage
from .tts_engine import CosyVoiceEngine, TtsUnavailable


def run_tts_job(
    database: Database,
    storage: Storage,
    engine: CosyVoiceEngine,
    project_id: str,
    job_id: str,
    request_data: dict[str, Any],
) -> None:
    request = TtsRequest.model_validate(request_data)
    try:
        database.update_job(
            job_id,
            status="running",
            stage="synthesizing",
            progress=5,
            message="正在准备 CosyVoice3 语音合成",
            started_at=utc_now(),
        )
        prompt_path = _get_prompt_path(database, storage, project_id, request)
        output_dir = storage.tts_dir(project_id) / job_id
        output_dir.mkdir(parents=True, exist_ok=True)
        database.update_job(job_id, progress=15, message="CosyVoice3 模型已准备，开始生成语音")
        output_path = engine.synthesize(
            text=request.text,
            output_dir=output_dir,
            model_id=request.model_id,
            mode=request.mode,
            prompt_audio=prompt_path,
            prompt_text=request.prompt_text,
            instruction=request.instruction,
            speed=request.speed,
            seed=request.seed,
            fp16=request.fp16,
            text_frontend=request.text_frontend,
        )

        database.update_job(job_id, progress=90, message="正在登记合成语音文件")
        values = storage.describe_file(
            output_path,
            project_id=project_id,
            kind="tts",
            filename=f"tts_{job_id}.wav",
            media_type="audio/wav",
        )
        artifact = database.create_artifact(project_id, values)
        database.update_job(
            job_id,
            status="completed",
            stage="synthesizing",
            progress=100,
            message="语音合成完成",
            metrics={
                "tts_artifact_id": artifact["id"],
                "engine": "cosyvoice",
                "model_id": request.model_id,
                "mode": request.mode,
            },
            finished_at=utc_now(),
        )
    except TtsUnavailable as exc:
        _mark_failed(database, job_id, "TTS_NOT_AVAILABLE", str(exc))
    except LookupError as exc:
        _mark_failed(database, job_id, "TTS_PROMPT_NOT_FOUND", str(exc))
    except FileNotFoundError as exc:
        _mark_failed(database, job_id, "TTS_INPUT_NOT_FOUND", str(exc))
    except Exception as exc:
        logging.getLogger(__name__).exception("TTS job %s failed", job_id)
        _mark_failed(database, job_id, "TTS_FAILED", str(exc))


def _get_prompt_path(
    database: Database,
    storage: Storage,
    project_id: str,
    request: TtsRequest,
) -> Path:
    artifact = database.get_project_artifact(project_id, request.prompt_artifact_id or "")
    if not artifact or artifact["kind"] not in {"reference", "source"}:
        raise LookupError("prompt_artifact_id 必须指向当前项目的 reference 或 source 音频产物")
    if artifact.get("duration_ms") and artifact["duration_ms"] > 30000:
        raise ValueError("CosyVoice 参考音频不能超过 30 秒")
    path = storage.path_for_key(artifact["storage_key"])
    if not path.is_file():
        raise FileNotFoundError(f"TTS prompt audio file not found: {path}")
    return path


def _mark_failed(database: Database, job_id: str, error_code: str, error_message: str) -> None:
    database.update_job(
        job_id,
        status="failed",
        stage="synthesizing",
        progress=0,
        message="语音合成失败",
        error_code=error_code,
        error_message=error_message,
        finished_at=utc_now(),
    )
