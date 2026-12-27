from __future__ import annotations

import logging
from typing import Any

from .audio_separator_engine import AudioSeparatorEngine, AudioSeparatorUnavailable
from .db import Database, utc_now
from .schemas import SeparationRequest
from .storage import Storage


def run_separation_job(
    database: Database,
    storage: Storage,
    engine: AudioSeparatorEngine,
    project_id: str,
    job_id: str,
    request_data: dict[str, Any],
) -> None:
    request = SeparationRequest.model_validate(request_data)
    try:
        database.update_job(
            job_id,
            status="running",
            stage="separating",
            progress=5,
            message="正在加载 audio-separator 模型",
            started_at=utc_now(),
        )
        source_artifact = database.get_source_artifact(project_id)
        if not source_artifact:
            raise ValueError("Project has no source audio")

        source_path = storage.path_for_key(source_artifact["storage_key"])
        output_dir = storage.separation_dir(project_id) / job_id
        output_dir.mkdir(parents=True, exist_ok=True)
        database.update_job(job_id, progress=15, message="模型已准备，开始分离音频")
        outputs = engine.separate(
            source_path,
            output_dir,
            model_id=request.model_id,
            denoise=request.denoise,
            dereverb=request.dereverb,
        )

        database.update_job(job_id, progress=90, message="正在登记人声和伴奏文件")
        artifact_ids: dict[str, str] = {}
        for kind in ("vocals", "instrumental"):
            path = outputs[kind]
            values = storage.describe_file(
                path,
                project_id=project_id,
                kind=kind,
                filename=path.name,
                media_type="audio/wav",
            )
            artifact = database.create_artifact(project_id, values)
            artifact_ids[kind] = artifact["id"]

        database.update_project_status(project_id, "separated")
        database.update_job(
            job_id,
            status="completed",
            stage="separating",
            progress=100,
            message="人声和伴奏分离完成",
            metrics={"vocals_artifact_id": artifact_ids["vocals"], "instrumental_artifact_id": artifact_ids["instrumental"]},
            finished_at=utc_now(),
        )
    except AudioSeparatorUnavailable as exc:
        _mark_failed(database, job_id, "AUDIO_SEPARATOR_NOT_INSTALLED", str(exc))
    except FileNotFoundError as exc:
        _mark_failed(database, job_id, "MODEL_OR_SOURCE_NOT_FOUND", str(exc))
    except Exception as exc:
        logging.getLogger(__name__).exception("Separation job %s failed", job_id)
        _mark_failed(database, job_id, "SEPARATION_FAILED", str(exc))


def _mark_failed(database: Database, job_id: str, error_code: str, error_message: str) -> None:
    database.update_job(
        job_id,
        status="failed",
        stage="separating",
        progress=0,
        message="分离失败",
        error_code=error_code,
        error_message=error_message,
        finished_at=utc_now(),
    )
