from __future__ import annotations

import logging
from typing import Any

from .audio_mixer import AudioMixer, AudioMixerUnavailable
from .db import Database, utc_now
from .schemas import MixRequest
from .storage import Storage


def run_mixing_job(
    database: Database,
    storage: Storage,
    mixer: AudioMixer,
    project_id: str,
    job_id: str,
    request_data: dict[str, Any],
    *,
    artifact_kind: str = "mix",
    segment_start_ms: int = 0,
    segment_end_ms: int | None = None,
) -> None:
    request = MixRequest.model_validate(request_data)
    try:
        database.update_job(
            job_id,
            status="running",
            stage="mixing",
            progress=5,
            message="正在准备混音试听" if artifact_kind == "preview" else "正在准备混音",
            started_at=utc_now(),
        )
        vocal_artifact = database.get_project_artifact(project_id, request.vocal_artifact_id)
        if not vocal_artifact or vocal_artifact["kind"] not in {"vocals", "converted_vocal", "tts"}:
            raise LookupError("The vocal artifact does not belong to this project")
        instrumental_artifact = database.get_project_artifact(project_id, request.instrumental_artifact_id)
        if not instrumental_artifact or instrumental_artifact["kind"] != "instrumental":
            raise LookupError("The instrumental artifact does not belong to this project")

        vocal_path = storage.path_for_key(vocal_artifact["storage_key"])
        instrumental_path = storage.path_for_key(instrumental_artifact["storage_key"])
        if not vocal_path.is_file():
            raise FileNotFoundError(f"Vocal artifact file not found: {vocal_path}")
        if not instrumental_path.is_file():
            raise FileNotFoundError(f"Instrumental artifact file not found: {instrumental_path}")

        output_dir = (
            storage.preview_dir(project_id) / job_id
            if artifact_kind == "preview"
            else storage.mix_dir(project_id) / job_id
        )
        output_dir.mkdir(parents=True, exist_ok=True)
        database.update_job(
            job_id,
            progress=15,
            message="开始处理试听片段" if artifact_kind == "preview" else "开始对齐人声和伴奏",
        )
        output_path = mixer.mix(
            vocal_path,
            instrumental_path,
            output_dir,
            vocal_gain_db=request.vocal_gain_db,
            instrumental_gain_db=request.instrumental_gain_db,
            fade_in_ms=request.fade_in_ms,
            fade_out_ms=request.fade_out_ms,
            auto_loudness=request.auto_loudness,
            output_format=request.format,
            sample_rate=request.sample_rate,
            preset=request.preset,
            auto_balance=request.auto_balance,
            music_ducking=request.music_ducking,
            ducking_db=request.ducking_db,
            clarity=request.clarity,
            naturalness=request.naturalness,
            start_ms=segment_start_ms,
            end_ms=segment_end_ms,
        )

        database.update_job(
            job_id,
            progress=90,
            message="正在登记试听文件" if artifact_kind == "preview" else "正在登记最终混音文件",
        )
        media_type = "audio/mpeg" if output_path.suffix.lower() == ".mp3" else "audio/wav"
        values = storage.describe_file(
            output_path,
            project_id=project_id,
            kind=artifact_kind,
            filename=output_path.name,
            media_type=media_type,
        )
        artifact = database.create_artifact(project_id, values)
        if artifact_kind == "mix":
            database.update_project_status(project_id, "mixed")
        database.update_job(
            job_id,
            status="completed",
            stage="mixing",
            progress=100,
            message="混音试听完成" if artifact_kind == "preview" else "最终混音完成",
            metrics={
                "mix_artifact_id": artifact["id"],
                "format": request.format,
                "preset": request.preset,
                "artifact_kind": artifact_kind,
            },
            finished_at=utc_now(),
        )
    except AudioMixerUnavailable as exc:
        _mark_failed(database, job_id, "MIXER_NOT_AVAILABLE", str(exc))
    except LookupError as exc:
        error_code = "INSTRUMENTAL_ARTIFACT_NOT_FOUND" if "instrumental" in str(exc).lower() else "VOCAL_ARTIFACT_NOT_FOUND"
        _mark_failed(database, job_id, error_code, str(exc))
    except FileNotFoundError as exc:
        _mark_failed(database, job_id, "MIX_ARTIFACT_FILE_NOT_FOUND", str(exc))
    except Exception as exc:
        logging.getLogger(__name__).exception("Mixing job %s failed", job_id)
        _mark_failed(database, job_id, "MIXING_FAILED", str(exc))


def _mark_failed(database: Database, job_id: str, error_code: str, error_message: str) -> None:
    database.update_job(
        job_id,
        status="failed",
        stage="mixing",
        progress=0,
        message="混音失败",
        error_code=error_code,
        error_message=error_message,
        finished_at=utc_now(),
    )
