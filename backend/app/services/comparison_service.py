from __future__ import annotations

import logging
import tempfile
from pathlib import Path

from ..audio.comparison import match_preview_levels
from ..audio.mixer import AudioMixer
from ..audio.segment import extract_audio_segment
from ..core.database import Database, utc_now
from ..core.storage import Storage
from ..jobs.inference_process import cancel_event
from ..model_management.catalog import ModelCatalog
from ..schemas.comparisons import ComparisonRequest
from .conversion_service import convert_segment


class ComparisonInputChanged(Exception):
    pass


def comparison_tracks(
    database: Database, storage: Storage, project_id: str, request: ComparisonRequest,
) -> tuple[dict, dict | None]:
    def track(artifact_id: str, kinds: set[str], label: str) -> dict:
        artifact = database.get_project_artifact(project_id, artifact_id)
        if not artifact:
            previous = database.get_artifact(artifact_id)
            if not previous:
                raise LookupError(f"找不到{label}音轨")
            if previous["project_id"] == project_id:
                raise ComparisonInputChanged(f"{label}音轨已更新，请刷新后重试")
        if not artifact or artifact["kind"] not in kinds:
            raise ValueError(f"请选择当前项目的{label}音轨")
        if not storage.path_for_key(artifact["storage_key"]).is_file():
            raise ValueError(f"{label}文件不存在")
        duration = artifact.get("duration_ms")
        if duration is not None and request.segment_end_ms > duration:
            raise ValueError(f"试听选段超出{label}时长")
        return artifact

    vocal = track(request.vocal_artifact_id, {"vocals", "converted_vocal", "tts"}, "人声")
    backing = None
    if request.instrumental_artifact_id:
        backing = track(request.instrumental_artifact_id, {"instrumental"}, "伴奏")
    return vocal, backing


def _check_cancelled() -> None:
    event = cancel_event.get()
    if event and event.is_set():
        raise InterruptedError("试听任务已取消")


def _mix_variants(
    request: ComparisonRequest, vocals: list[Path], segment: Path, backing: Path, output_dir: Path,
) -> list[Path]:
    mixer = AudioMixer()
    mixes = []
    shifted = {0: backing}
    for index, (variant, vocal) in enumerate(zip(request.variants, vocals)):
        _check_cancelled()
        pitch = variant.conversion.pitch_shift
        shift = pitch if pitch % 12 else 0
        if shift not in shifted:
            shifted[shift] = mixer.transpose_instrumental(backing, shift, backing.with_name(f"backing_{shift}.wav"))
        mixed = mixer.mix(
            vocal, shifted[shift], backing.parent / f"mix_{index}", original_vocal_path=segment,
            vocal_gain_db=0, instrumental_gain_db=0, fade_in_ms=0, fade_out_ms=0,
            auto_loudness=True, output_format="wav", sample_rate=44100,
        )
        mixes.append(mixed)
    return match_preview_levels(mixes, output_dir, "mix")


def run_comparison_job(
    database: Database, storage: Storage, models: ModelCatalog,
    project_id: str, job_id: str, request_data: dict,
) -> None:
    request = ComparisonRequest.model_validate(request_data)
    try:
        database.update_job(
            job_id, status="running", stage="converting", progress=5,
            message="正在截取试听片段", started_at=utc_now(),
        )
        vocal, backing = comparison_tracks(database, storage, project_id, request)
        output_dir = storage.preview_dir(project_id) / job_id
        output_dir.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=output_dir) as temp:
            work = Path(temp)
            segment = work / "vocal.wav"
            accompaniment = work / "backing.wav"
            for track, path in ((vocal, segment), (backing, accompaniment)):
                if track:
                    extract_audio_segment(
                        storage.path_for_key(track["storage_key"]), path,
                        start_ms=request.segment_start_ms, end_ms=request.segment_end_ms,
                    )

            converted = []
            count = len(request.variants)
            for index, variant in enumerate(request.variants):
                _check_cancelled()
                database.update_job(
                    job_id, progress=10 + 70 * index // count,
                    message=f"正在生成试听 {index + 1}/{count} · {variant.name}",
                )
                variant_dir = work / f"variant_{index}"
                variant_dir.mkdir()
                converted_path = convert_segment(
                    database, storage, models, project_id, variant.conversion, segment, variant_dir,
                )
                converted.append(converted_path)

            _check_cancelled()
            database.update_job(job_id, stage="mixing", progress=80, message="正在匹配各版本的试听响度")
            dry = match_preview_levels(converted, output_dir, "vocal")
            mixes = _mix_variants(request, dry, segment, accompaniment, output_dir) if backing else []

        database.update_job(job_id, progress=95, message="正在登记试听版本")
        outputs = {}
        for path in dry + mixes:
            _check_cancelled()
            outputs[path.stem] = storage.describe_file(
                path, project_id=project_id, kind="preview", media_type="audio/wav",
            )

        database.complete_job(
            job_id, outputs, message="多音色对比试听已生成",
            metrics_builder=lambda ids: {
                "variants": [
                    {
                        **variant.model_dump(),
                        "preview_artifact_id": ids[dry[index].stem],
                        "preview_mix_artifact_id": ids[mixes[index].stem] if mixes else None,
                    }
                    for index, variant in enumerate(request.variants)
                ]
            },
        )
    except (InterruptedError, ComparisonInputChanged) as exc:
        database.update_job(job_id, status="cancelled", message=str(exc), finished_at=utc_now())
    except Exception as exc:
        logging.getLogger(__name__).exception("Voice comparison job %s failed", job_id)
        database.update_job(
            job_id, status="failed", message="多音色对比试听失败", error_code="COMPARISON_FAILED",
            error_message=str(exc), finished_at=utc_now(),
        )
