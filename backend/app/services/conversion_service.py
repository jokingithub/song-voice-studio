from __future__ import annotations

import logging
import tempfile
from pathlib import Path
from typing import Any

from ..audio.mixer import AudioMixer
from ..audio.segment import PreviewSegmentError, extract_audio_segment
from ..core.database import Database, utc_now
from ..core.storage import Storage
from ..engines.rvc.engine import RvcEngine, RvcUnavailable
from ..engines.seed_vc.engine import SeedVcEngine, SeedVcUnavailable
from ..model_management.catalog import ModelCatalog
from ..schemas.conversion import ConversionPreviewRequest, ConversionRequest, ConversionSettings


def _reference_path(database: Database, storage: Storage, project_id: str, reference_id: str | None) -> Path:
    reference = database.get_project_artifact(project_id, reference_id or "")
    if not reference or reference["kind"] != "reference":
        raise LookupError("reference_artifact_id 必须指向当前项目的参考音频")
    path = storage.path_for_key(reference["storage_key"])
    if not path.is_file():
        raise FileNotFoundError("参考音频文件不存在")
    return path


def validate_conversion_settings(
    database: Database, storage: Storage, models: ModelCatalog, project_id: str, settings: ConversionSettings,
) -> None:
    try:
        if settings.engine == "rvc":
            models.rvc.validate_request(settings.voice_model_id, settings.index_model_id, settings.f0_method)
        else:
            _reference_path(database, storage, project_id, settings.reference_artifact_id)
            models.seed_vc.resolve_model(settings.voice_model_id, settings.f0_condition)
    except (FileNotFoundError, LookupError, RvcUnavailable, SeedVcUnavailable) as exc:
        raise ValueError(str(exc)) from exc


def _render_seedvc(
    engine: SeedVcEngine, settings: ConversionSettings, source: Path, reference: Path, output_dir: Path,
) -> Path:
    return engine.convert(
        source, reference, output_dir,
        model_id=settings.voice_model_id,
        diffusion_steps=settings.diffusion_steps,
        length_adjust=settings.length_adjust,
        inference_cfg_rate=settings.inference_cfg_rate,
        f0_condition=settings.f0_condition,
        auto_f0_adjust=settings.auto_f0_adjust,
        pitch_shift=settings.pitch_shift,
    )


def _render_rvc(engine: RvcEngine, settings: ConversionSettings, source: Path, output_dir: Path) -> Path:
    return engine.convert(
        source, output_dir,
        model_id=settings.voice_model_id,
        index_model_id=settings.index_model_id,
        f0_method=settings.f0_method,
        pitch_shift=settings.pitch_shift,
        index_rate=settings.index_rate,
        protect=settings.protect,
    )


def convert_segment(
    database: Database, storage: Storage, models: ModelCatalog, project_id: str,
    settings: ConversionSettings, segment: Path, output_dir: Path,
) -> Path:
    if settings.engine == "rvc":
        return _render_rvc(models.rvc, settings, segment, output_dir)
    reference = _reference_path(database, storage, project_id, settings.reference_artifact_id)
    return _render_seedvc(models.seed_vc, settings, segment, reference, output_dir)


def _conversion_settings(request: ConversionRequest) -> dict[str, Any]:
    settings = {
        "engine": request.engine,
        "vocal_artifact_id": request.vocal_artifact_id,
        "voice_model_id": request.voice_model_id,
        "pitch_shift": request.pitch_shift,
    }
    if request.engine == "rvc":
        return {
            **settings,
            "index_model_id": request.index_model_id,
            "use_index": request.use_index,
            "f0_method": request.f0_method or "rmvpe",
            "index_rate": request.index_rate,
            "protect": request.protect,
        }
    return {
        **settings,
        "diffusion_steps": request.diffusion_steps,
        "inference_cfg_rate": request.inference_cfg_rate,
        "reference_artifact_id": request.reference_artifact_id,
        "auto_f0_adjust": request.auto_f0_adjust,
        "length_adjust": request.length_adjust,
        "f0_condition": request.f0_condition,
    }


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
        output_path = _render_seedvc(engine, request, source_path, reference_path, output_dir)

        database.update_job(job_id, progress=90, message="正在登记转换后的人声文件")
        values = storage.describe_file(
            output_path,
            project_id=project_id,
            kind="converted_vocal",
            filename=output_path.name,
            media_type="audio/wav",
        )
        database.complete_job(
            job_id,
            {"converted_vocal_artifact_id": values},
            message="Seed-VC 人声转换完成",
            project_status="converted",
            metrics=_conversion_settings(request),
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


def _finish_preview(
    database: Database,
    storage: Storage,
    project_id: str,
    job_id: str,
    request: ConversionPreviewRequest,
    segment: Path,
    converted: Path,
) -> None:
    start_ms, end_ms = request.segment_start_ms, request.segment_end_ms
    database.update_job(job_id, progress=90, message="正在准备试听音轨")
    outputs = {
        "preview_artifact_id": storage.describe_file(
            converted, project_id=project_id, kind="preview",
            filename=f"preview_{start_ms}_{end_ms}_{converted.name}", media_type="audio/wav",
        )
    }
    if request.instrumental_artifact_id:
        backing = database.get_project_artifact(project_id, request.instrumental_artifact_id)
        if not backing or backing["kind"] != "instrumental":
            raise PreviewSegmentError("请选择当前项目的伴奏音轨")
        # The converted file already starts at zero. Cut the same interval out
        # of the backing before transposing, so a short audition stays cheap.
        mixer = AudioMixer()
        with tempfile.TemporaryDirectory(dir=converted.parent) as temp_dir:
            clip = Path(temp_dir) / "backing.wav"
            extract_audio_segment(storage.path_for_key(backing["storage_key"]), clip, start_ms=start_ms, end_ms=end_ms)
            backing_path = mixer.transpose_instrumental(
                clip, request.instrumental_pitch_shift or 0, clip.with_name("shifted.wav")
            )
            mixed = mixer.mix(
                converted, backing_path, converted.parent, original_vocal_path=segment,
                vocal_gain_db=0, instrumental_gain_db=0, fade_in_ms=0, fade_out_ms=0,
                auto_loudness=True, output_format="wav", sample_rate=44100,
            )
        outputs["preview_mix_artifact_id"] = storage.describe_file(
            mixed, project_id=project_id, kind="preview",
            filename=f"preview_{start_ms}_{end_ms}_mix.wav", media_type="audio/wav",
        )
    database.complete_job(
        job_id, outputs, message="试听片段生成完成",
        metrics={
            **_conversion_settings(request),
            "segment_start_ms": start_ms,
            "segment_end_ms": end_ms,
            "instrumental_artifact_id": request.instrumental_artifact_id,
            "instrumental_pitch_shift": request.instrumental_pitch_shift,
        },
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
        extract_audio_segment(
            source_path,
            segment_path,
            start_ms=request.segment_start_ms,
            end_ms=request.segment_end_ms,
        )
        database.update_job(job_id, progress=15, message="片段已截取，开始 Seed-VC 试听推理")
        output_path = _render_seedvc(engine, request, segment_path, reference_path, output_dir)

        _finish_preview(database, storage, project_id, job_id, request, segment_path, output_path)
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
) -> tuple[Path, Path]:
    if request.engine != "seedvc":
        raise ValueError(f"Unsupported conversion engine: {request.engine}")

    vocal_artifact = database.get_project_artifact(project_id, request.vocal_artifact_id)
    if not vocal_artifact or vocal_artifact["kind"] not in {"vocals", "converted_vocal", "tts"}:
        raise LookupError("The vocal artifact does not belong to this project or is not a vocal file")
    source_path = storage.path_for_key(vocal_artifact["storage_key"])
    reference_path = _reference_path(database, storage, project_id, request.reference_artifact_id)
    if not source_path.is_file():
        raise FileNotFoundError(f"Vocal artifact file not found: {source_path}")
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
        output_path = _render_rvc(engine, request, source_path, output_dir)

        database.update_job(job_id, progress=90, message="正在登记 RVC 转换后的人声文件")
        values = storage.describe_file(
            output_path,
            project_id=project_id,
            kind="converted_vocal",
            filename=output_path.name,
            media_type="audio/wav",
        )
        database.complete_job(
            job_id,
            {"converted_vocal_artifact_id": values},
            message="RVC 人声转换完成",
            project_status="converted",
            metrics=_conversion_settings(request),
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
        extract_audio_segment(
            source_path,
            segment_path,
            start_ms=request.segment_start_ms,
            end_ms=request.segment_end_ms,
        )
        database.update_job(job_id, progress=15, message="片段已截取，开始 RVC 试听推理")
        output_path = _render_rvc(engine, request, segment_path, output_dir)

        _finish_preview(database, storage, project_id, job_id, request, segment_path, output_path)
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
