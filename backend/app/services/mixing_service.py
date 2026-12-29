from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from ..audio.mixer import AudioMixer, AudioMixerUnavailable
from ..core.database import Database, utc_now
from ..schemas import MixRequest
from ..core.storage import Storage


def instrumental_for_mix(storage: Storage, artifact: dict[str, Any], semitones: int) -> Path:
    source = storage.path_for_key(artifact["storage_key"])
    if not source.is_file():
        raise FileNotFoundError(f"Instrumental artifact file not found: {source}")
    if semitones == 0:
        return source
    # Playback and export must use the same render, always based on the original stem.
    cache = storage.preview_dir(artifact["project_id"]) / f"backing_{artifact['id']}_{semitones}.wav"
    return AudioMixer.transpose_instrumental(source, semitones, cache)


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
        if not vocal_path.is_file():
            raise FileNotFoundError(f"Vocal artifact file not found: {vocal_path}")
        original_path = None
        if request.original_vocal_artifact_id:
            original = database.get_project_artifact(project_id, request.original_vocal_artifact_id)
            if not original or original["kind"] != "vocals":
                raise LookupError("Original vocal must be the separated vocal from this project")
            original_path = storage.path_for_key(original["storage_key"])
        instrumental_path = instrumental_for_mix(storage, instrumental_artifact, request.instrumental_pitch_shift)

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
            original_vocal_path=original_path,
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
        database.complete_job(
            job_id,
            {"mix_artifact_id": values},
            project_status="mixed" if artifact_kind == "mix" else None,
            message="混音试听完成" if artifact_kind == "preview" else "最终混音完成",
            metrics={
                **request.model_dump(),
                "artifact_kind": artifact_kind,
            },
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
