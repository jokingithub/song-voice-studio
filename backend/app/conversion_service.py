from __future__ import annotations

import logging
from typing import Any

from .audio_segment import PreviewSegmentError, extract_audio_segment
from .db import Database, utc_now
from .rvc_engine import RvcEngine, RvcUnavailable
from .schemas import ConversionPreviewRequest, ConversionRequest
from .seed_vc_engine import SeedVcEngine, SeedVcUnavailable
from .storage import Storage


def run_conversion_job(
    database: Database,
    storage: Storage,
    engine: SeedVcEngine,
    project_id: str,
    job_id: str,
    request_data: dict[str, Any],
) -> None:
    request = ConversionRequest.model_validate(request_data)
    try:
        database.update_job(
            job_id,
            status="running",
            stage="converting",
            progress=5,
            message="正在准备 Seed-VC 转换",
            started_at=utc_now(),
        )

        source_path, reference_path = _get_seedvc_inputs(database, storage, project_id, request)

        output_dir = storage.conversion_dir(project_id) / job_id
        output_dir.mkdir(parents=True, exist_ok=True)
        database.update_job(job_id, progress=15, message="Seed-VC 模型已准备，开始推理")
        output_path = engine.convert(
            source_path,
            reference_path,
            output_dir,
            model_id=request.voice_model_id,
            diffusion_steps=request.diffusion_steps,
            length_adjust=request.length_adjust,
            inference_cfg_rate=request.inference_cfg_rate,
            f0_condition=request.f0_condition,
            auto_f0_adjust=request.auto_f0_adjust,
            pitch_shift=request.pitch_shift,
        )

        database.update_job(job_id, progress=90, message="正在登记转换后的人声文件")
        values = storage.describe_file(
            output_path,
            project_id=project_id,
            kind="converted_vocal",
            filename=output_path.name,
            media_type="audio/wav",
        )
        artifact = database.create_artifact(project_id, values)
        database.update_project_status(project_id, "converted")
        database.update_job(
            job_id,
            status="completed",
            stage="converting",
            progress=100,
            message="Seed-VC 人声转换完成",
            metrics={"converted_vocal_artifact_id": artifact["id"], "engine": "seedvc"},
            finished_at=utc_now(),
        )
    except SeedVcUnavailable as exc:
        _mark_failed(database, job_id, "SEEDVC_NOT_AVAILABLE", str(exc))
    except LookupError as exc:
        message = str(exc)
        error_code = "REFERENCE_ARTIFACT_NOT_FOUND" if "reference" in message.lower() else "VOCAL_ARTIFACT_NOT_FOUND"
        _mark_failed(database, job_id, error_code, message)
    except FileNotFoundError as exc:
        _mark_failed(database, job_id, "SEEDVC_NOT_AVAILABLE", str(exc))
    except Exception as exc:
        logging.getLogger(__name__).exception("Seed-VC conversion job %s failed", job_id)
        _mark_failed(database, job_id, "SEEDVC_CONVERSION_FAILED", str(exc))


def _mark_failed(database: Database, job_id: str, error_code: str, error_message: str) -> None:
    database.update_job(
        job_id,
        status="failed",
        stage="converting",
        progress=0,
        message="Seed-VC 转换失败",
        error_code=error_code,
        error_message=error_message,
        finished_at=utc_now(),
    )


def run_conversion_preview_job(
    database: Database,
    storage: Storage,
    engine: SeedVcEngine,
    project_id: str,
    job_id: str,
    request_data: dict[str, Any],
) -> None:
    request = ConversionPreviewRequest.model_validate(request_data)
    segment_path = None
    try:
        database.update_job(
            job_id,
            status="running",
            stage="converting",
            progress=5,
            message="正在准备 Seed-VC 试听片段",
            started_at=utc_now(),
        )
        source_path, reference_path = _get_seedvc_inputs(database, storage, project_id, request)
        output_dir = storage.preview_dir(project_id) / job_id
        output_dir.mkdir(parents=True, exist_ok=True)
        segment_path = output_dir / ".preview_source.wav"
        start_ms, end_ms = extract_audio_segment(
            source_path,
            segment_path,
            start_ms=request.segment_start_ms,
            end_ms=request.segment_end_ms,
        )
        database.update_job(job_id, progress=15, message="片段已截取，开始 Seed-VC 试听推理")
        output_path = engine.convert(
            segment_path,
            reference_path,
            output_dir,
            model_id=request.voice_model_id,
            diffusion_steps=request.diffusion_steps,
            length_adjust=request.length_adjust,
            inference_cfg_rate=request.inference_cfg_rate,
            f0_condition=request.f0_condition,
            auto_f0_adjust=request.auto_f0_adjust,
            pitch_shift=request.pitch_shift,
        )

        database.update_job(job_id, progress=90, message="正在登记试听文件")
        values = storage.describe_file(
            output_path,
            project_id=project_id,
            kind="preview",
            filename=f"preview_{start_ms}_{end_ms}_{output_path.name}",
            media_type="audio/wav",
        )
        artifact = database.create_artifact(project_id, values)
        database.update_job(
            job_id,
            status="completed",
            stage="converting",
            progress=100,
            message="Seed-VC 试听片段生成完成",
            metrics={
                "preview_artifact_id": artifact["id"],
                "segment_start_ms": start_ms,
                "segment_end_ms": end_ms,
                "engine": "seedvc",
            },
            finished_at=utc_now(),
        )
    except SeedVcUnavailable as exc:
        _mark_failed(database, job_id, "SEEDVC_NOT_AVAILABLE", str(exc))
    except PreviewSegmentError as exc:
        _mark_failed(database, job_id, "PREVIEW_SEGMENT_INVALID", str(exc))
    except LookupError as exc:
        message = str(exc)
        error_code = "REFERENCE_ARTIFACT_NOT_FOUND" if "reference" in message.lower() else "VOCAL_ARTIFACT_NOT_FOUND"
        _mark_failed(database, job_id, error_code, message)
    except FileNotFoundError as exc:
        _mark_failed(database, job_id, "SEEDVC_NOT_AVAILABLE", str(exc))
    except Exception as exc:
        logging.getLogger(__name__).exception("Seed-VC preview job %s failed", job_id)
        _mark_failed(database, job_id, "PREVIEW_FAILED", str(exc))
    finally:
        if segment_path and segment_path.is_file():
            segment_path.unlink()


def _get_seedvc_inputs(
    database: Database,
    storage: Storage,
    project_id: str,
    request: ConversionRequest,
) -> tuple[Any, Any]:
    if request.engine != "seedvc":
        raise ValueError(f"Unsupported conversion engine: {request.engine}")

    vocal_artifact = database.get_project_artifact(project_id, request.vocal_artifact_id)
    if not vocal_artifact or vocal_artifact["kind"] not in {"vocals", "converted_vocal", "tts"}:
        raise LookupError("The vocal artifact does not belong to this project or is not a vocal file")
    reference_artifact = database.get_project_artifact(project_id, request.reference_artifact_id or "")
    if not reference_artifact or reference_artifact["kind"] != "reference":
        raise LookupError("The reference artifact does not belong to this project")

    source_path = storage.path_for_key(vocal_artifact["storage_key"])
    reference_path = storage.path_for_key(reference_artifact["storage_key"])
    if not source_path.is_file():
        raise FileNotFoundError(f"Vocal artifact file not found: {source_path}")
    if not reference_path.is_file():
        raise FileNotFoundError(f"Reference artifact file not found: {reference_path}")
    return source_path, reference_path


def run_rvc_conversion_job(
    database: Database,
    storage: Storage,
    engine: RvcEngine,
    project_id: str,
    job_id: str,
    request_data: dict[str, Any],
) -> None:
    request = ConversionRequest.model_validate(request_data)
    try:
        database.update_job(
            job_id,
            status="running",
            stage="converting",
            progress=5,
            message="正在准备 RVC 转换",
            started_at=utc_now(),
        )
        source_path = _get_rvc_input(database, storage, project_id, request)
        output_dir = storage.conversion_dir(project_id) / job_id
        output_dir.mkdir(parents=True, exist_ok=True)
        database.update_job(job_id, progress=15, message="RVC 模型已准备，开始推理")
        output_path = engine.convert(
            source_path,
            output_dir,
            model_id=request.voice_model_id,
            index_model_id=request.index_model_id,
            f0_method=request.f0_method,
            pitch_shift=request.pitch_shift,
            index_rate=request.index_rate,
            protect=request.protect,
        )

        database.update_job(job_id, progress=90, message="正在登记 RVC 转换后的人声文件")
        values = storage.describe_file(
            output_path,
            project_id=project_id,
            kind="converted_vocal",
            filename=output_path.name,
            media_type="audio/wav",
        )
        artifact = database.create_artifact(project_id, values)
        database.update_project_status(project_id, "converted")
        database.update_job(
            job_id,
            status="completed",
            stage="converting",
            progress=100,
            message="RVC 人声转换完成",
            metrics={
                "converted_vocal_artifact_id": artifact["id"],
                "engine": "rvc",
                "voice_model_id": request.voice_model_id,
                "index_model_id": request.index_model_id,
                "f0_method": request.f0_method or "rmvpe",
                "pitch_shift": request.pitch_shift,
                "index_rate": request.index_rate,
                "protect": request.protect,
            },
            finished_at=utc_now(),
        )
    except RvcUnavailable as exc:
        _mark_rvc_failed(database, job_id, "RVC_NOT_AVAILABLE", str(exc))
    except (LookupError, FileNotFoundError) as exc:
        _mark_rvc_failed(database, job_id, "RVC_INPUT_NOT_FOUND", str(exc))
    except Exception as exc:
        logging.getLogger(__name__).exception("RVC conversion job %s failed", job_id)
        _mark_rvc_failed(database, job_id, "RVC_CONVERSION_FAILED", str(exc))


def run_rvc_conversion_preview_job(
    database: Database,
    storage: Storage,
    engine: RvcEngine,
    project_id: str,
    job_id: str,
    request_data: dict[str, Any],
) -> None:
    request = ConversionPreviewRequest.model_validate(request_data)
    segment_path = None
    try:
        database.update_job(
            job_id,
            status="running",
            stage="converting",
            progress=5,
            message="正在准备 RVC 试听片段",
            started_at=utc_now(),
        )
        source_path = _get_rvc_input(database, storage, project_id, request)
        output_dir = storage.preview_dir(project_id) / job_id
        output_dir.mkdir(parents=True, exist_ok=True)
        segment_path = output_dir / ".preview_source.wav"
        start_ms, end_ms = extract_audio_segment(
            source_path,
            segment_path,
            start_ms=request.segment_start_ms,
            end_ms=request.segment_end_ms,
        )
        database.update_job(job_id, progress=15, message="片段已截取，开始 RVC 试听推理")
        output_path = engine.convert(
            segment_path,
            output_dir,
            model_id=request.voice_model_id,
            index_model_id=request.index_model_id,
            f0_method=request.f0_method,
            pitch_shift=request.pitch_shift,
            index_rate=request.index_rate,
            protect=request.protect,
        )

        database.update_job(job_id, progress=90, message="正在登记 RVC 试听文件")
        values = storage.describe_file(
            output_path,
            project_id=project_id,
            kind="preview",
            filename=f"preview_{start_ms}_{end_ms}_{output_path.name}",
            media_type="audio/wav",
        )
        artifact = database.create_artifact(project_id, values)
        database.update_job(
            job_id,
            status="completed",
            stage="converting",
            progress=100,
            message="RVC 试听片段生成完成",
            metrics={
                "preview_artifact_id": artifact["id"],
                "segment_start_ms": start_ms,
                "segment_end_ms": end_ms,
                "engine": "rvc",
                "voice_model_id": request.voice_model_id,
                "f0_method": request.f0_method or "rmvpe",
            },
            finished_at=utc_now(),
        )
    except RvcUnavailable as exc:
        _mark_rvc_failed(database, job_id, "RVC_NOT_AVAILABLE", str(exc))
    except PreviewSegmentError as exc:
        _mark_rvc_failed(database, job_id, "PREVIEW_SEGMENT_INVALID", str(exc))
    except (LookupError, FileNotFoundError) as exc:
        _mark_rvc_failed(database, job_id, "RVC_INPUT_NOT_FOUND", str(exc))
    except Exception as exc:
        logging.getLogger(__name__).exception("RVC preview job %s failed", job_id)
        _mark_rvc_failed(database, job_id, "RVC_PREVIEW_FAILED", str(exc))
    finally:
        if segment_path and segment_path.is_file():
            segment_path.unlink()


def _mark_rvc_failed(database: Database, job_id: str, error_code: str, error_message: str) -> None:
    database.update_job(
        job_id,
        status="failed",
        stage="converting",
        progress=0,
        message="RVC 转换失败",
        error_code=error_code,
        error_message=error_message,
        finished_at=utc_now(),
    )


def _get_rvc_input(
    database: Database,
    storage: Storage,
    project_id: str,
    request: ConversionRequest,
) -> Any:
    if request.engine != "rvc":
        raise ValueError(f"Unsupported conversion engine: {request.engine}")
    vocal_artifact = database.get_project_artifact(project_id, request.vocal_artifact_id)
    if not vocal_artifact or vocal_artifact["kind"] not in {"vocals", "converted_vocal", "tts"}:
        raise LookupError("The vocal artifact does not belong to this project or is not a vocal file")
    source_path = storage.path_for_key(vocal_artifact["storage_key"])
    if not source_path.is_file():
        raise FileNotFoundError(f"Vocal artifact file not found: {source_path}")
    return source_path
