from __future__ import annotations

import logging
import tempfile
from pathlib import Path
from typing import Any

import soundfile as sf

from ..audio.segment import extract_audio_segment
from ..audio.splice import splice_segment
from ..core.database import Database, utc_now
from ..core.storage import Storage
from ..jobs.inference_process import cancel_event
from ..model_management.catalog import ModelCatalog
from ..schemas.edits import EditPreviewRequest
from .conversion_service import convert_segment, validate_conversion_settings


class EditConflict(RuntimeError):
    """The requested edit no longer targets the active vocal tracks."""


def _active_tracks(database: Database, project_id: str, request: EditPreviewRequest) -> tuple[dict, dict]:
    tracks = {item["kind"]: item for item in database.list_artifacts(project_id)}

    def current(artifact_id: str, track: dict | None, kinds: set[str], label: str) -> dict:
        if track and track["id"] == artifact_id:
            return track
        previous = database.get_artifact(artifact_id)
        if not previous:
            raise LookupError(f"找不到{label}音轨")
        if previous["project_id"] != project_id or previous["kind"] not in kinds:
            raise ValueError(f"请选择当前项目的{label}音轨")
        raise EditConflict(f"{label}已切换，请刷新项目并重新选段")

    vocal = current(request.vocal_artifact_id, tracks.get("vocals"), {"vocals"}, "分离人声")
    base = current(
        request.base_artifact_id, tracks.get("converted_vocal", vocal), {"vocals", "converted_vocal"}, "基准人声",
    )
    return base, vocal


def validate_edit_preview(
    database: Database,
    storage: Storage,
    models: ModelCatalog,
    project_id: str,
    request: EditPreviewRequest,
) -> dict:
    base, vocal = _active_tracks(database, project_id, request)
    for key in {base["storage_key"], vocal["storage_key"]}:
        try:
            info = sf.info(storage.path_for_key(key))
        except (OSError, RuntimeError) as exc:
            raise ValueError("无法读取局部重做所需的人声文件") from exc
        if request.segment_end_ms > round(info.frames * 1000 / info.samplerate):
            raise ValueError("局部重做选段超出人声时长")
    validate_conversion_settings(database, storage, models, project_id, request.conversion)
    return vocal


def run_edit_preview_job(
    database: Database,
    storage: Storage,
    models: ModelCatalog,
    project_id: str,
    job_id: str,
    request_data: dict[str, Any],
) -> None:
    request = EditPreviewRequest.model_validate(request_data)
    try:
        database.update_job(
            job_id, status="running", stage="converting", progress=5,
            message="正在截取原始人声", started_at=utc_now(),
        )
        base, vocal = _active_tracks(database, project_id, request)
        output_dir = storage.preview_dir(project_id) / job_id
        output_dir.mkdir(parents=True, exist_ok=True)
        output = output_dir / "edit_preview.wav"
        cancel = cancel_event.get()
        with tempfile.TemporaryDirectory(dir=output_dir) as temporary:
            work = Path(temporary)
            segment = work / "source.wav"
            extract_audio_segment(
                storage.path_for_key(vocal["storage_key"]), segment,
                start_ms=request.segment_start_ms, end_ms=request.segment_end_ms,
            )
            if cancel and cancel.is_set():
                raise InterruptedError("任务已取消")
            database.update_job(job_id, progress=15, message="正在转换选段人声")
            converted = convert_segment(database, storage, models, project_id, request.conversion, segment, work)
            if cancel and cancel.is_set():
                raise InterruptedError("任务已取消")
            database.update_job(job_id, stage="aligning", progress=80, message="正在拼接整轨试听")
            splice_segment(
                storage.path_for_key(base["storage_key"]), converted, output,
                start_ms=request.segment_start_ms, end_ms=request.segment_end_ms,
                crossfade_ms=request.crossfade_ms, cancel=cancel,
            )

        preview = storage.describe_file(output, project_id=project_id, kind="preview", media_type="audio/wav")
        # A version restore may have changed the active base during inference.
        _active_tracks(database, project_id, request)
        database.complete_job(
            job_id, {"preview_artifact_id": preview}, message="局部重做试听完成", metrics=request.model_dump(),
        )
    except (EditConflict, InterruptedError) as exc:
        database.update_job(job_id, status="cancelled", message=str(exc), finished_at=utc_now())
    except Exception as exc:
        logging.getLogger(__name__).exception("Edit preview job %s failed", job_id)
        database.update_job(
            job_id, status="failed", message="局部重做试听失败", error_code="EDIT_PREVIEW_FAILED",
            error_message=str(exc), finished_at=utc_now(),
        )
