from __future__ import annotations

import hashlib
import json
import logging
import tempfile
from dataclasses import dataclass
from pathlib import Path

import soundfile as sf

from ..audio.splice import _fit_segment
from ..audio.studio import read_audio
from ..audio.timeline import FRAMES_PER_MS, MAX_WAV_MS, RATE, RenderTrack, mix_timeline, prepare_clip
from ..core.database import Database, utc_now
from ..core.storage import Storage
from ..core.timeline import TimelineConflict, current_snapshot, load_timeline, save_timeline
from ..jobs.inference_process import cancel_event
from ..model_management.catalog import ModelCatalog
from ..schemas.timeline import Clip, Timeline, TimelineRender, Track
from .conversion_service import convert_segment, validate_conversion_settings


@dataclass
class RenderPlan:
    source_id: str | None
    tracks: list[Track]
    inputs: dict[str, Path]
    end_ms: int


def _audio_inputs(database: Database, storage: Storage, project_id: str, tracks: list[Track]) -> dict[str, Path]:
    artifacts = {}
    paths = {}

    def resolve(artifact_id: str) -> dict:
        if artifact_id in artifacts:
            return artifacts[artifact_id]
        artifact = database.get_project_artifact(project_id, artifact_id)
        if not artifact:
            earlier = database.get_artifact(artifact_id)
            if earlier and earlier["project_id"] == project_id:
                raise TimelineConflict("素材来自已替换的原唱，请重新选择")
            raise LookupError("找不到该项目的音频素材")
        if artifact["kind"] in {"model", "video", "subtitle"}:
            raise ValueError("请选择音频素材")
        path = storage.path_for_key(artifact["storage_key"])
        if not path.is_file():
            raise LookupError("音频素材文件不存在")
        artifacts[artifact_id] = artifact
        paths[artifact_id] = path
        return artifact

    for track in tracks:
        for clip in track.clips:
            artifact = resolve(clip.artifact_id)
            if artifact["duration_ms"] is not None and clip.end_ms > artifact["duration_ms"]:
                raise ValueError(f"轨道「{track.name}」的片段超出素材时长")
            if clip.conversion and clip.conversion.engine == "seedvc":
                reference_id = clip.conversion.reference_artifact_id
                if not reference_id or resolve(reference_id)["kind"] != "reference":
                    raise ValueError("Seed-VC 片段需要本项目的参考音频")
    return paths


def update_timeline(database: Database, storage: Storage, project_id: str, state: Timeline) -> dict:
    previous = load_timeline(database, project_id, state.revision)
    _audio_inputs(database, storage, project_id, state.tracks)
    return save_timeline(database, project_id, previous, state.model_dump()["tracks"])


def prepare_render(
    database: Database, storage: Storage, models: ModelCatalog, project_id: str, request: TimelineRender,
) -> RenderPlan:
    snapshot = load_timeline(database, project_id, request.revision)
    state = Timeline.model_validate(snapshot.state())
    duration = max((clip.stop_ms for track in state.tracks for clip in track.clips), default=0)
    if not duration:
        raise TimelineConflict("请先添加并保存音频片段")
    end_ms = request.end_ms if request.end_ms is not None else duration
    if end_ms > duration or request.start_ms >= end_ms:
        raise ValueError("渲染选区超出时间线范围")
    if end_ms - request.start_ms > MAX_WAV_MS:
        raise ValueError("选区超过 WAV 文件容量，请缩短导出范围")

    solo = any(track.solo and not track.mute for track in state.tracks)
    tracks = []
    for track in state.tracks:
        if track.mute or (solo and not track.solo):
            continue
        clips = [clip for clip in track.clips if clip.position_ms < end_ms and clip.stop_ms > request.start_ms]
        if clips:
            tracks.append(track.model_copy(update={"clips": clips}))
    if not tracks:
        raise TimelineConflict("选区中没有可播放的片段，请检查静音和独奏设置")
    inputs = _audio_inputs(database, storage, project_id, tracks)
    for track in tracks:
        for clip in track.clips:
            if clip.duration_ms > MAX_WAV_MS:
                raise ValueError("片段超过 WAV 文件容量，请先拆分片段")
            if clip.conversion:
                validate_conversion_settings(database, storage, models, project_id, clip.conversion)
    return RenderPlan(snapshot.source_id, tracks, inputs, end_ms)


def _cache_key(clip: Clip, plan: RenderPlan, models: ModelCatalog) -> str:
    files = [plan.inputs[clip.artifact_id]]
    settings = clip.conversion
    if settings:
        if settings.engine == "rvc":
            resolved = models.rvc.validate_request(settings.voice_model_id, settings.index_model_id, settings.f0_method)
        else:
            resolved = models.seed_vc.resolve_model(settings.voice_model_id, settings.f0_condition)
            files.append(plan.inputs[settings.reference_artifact_id])
        files.extend(path for path in resolved if isinstance(path, Path))
    # Timing on the destination, fades, gain, pan, and solo only affect the mix.
    parameters = clip.model_dump(include={"artifact_id", "start_ms", "end_ms", "conversion", "tuning", "pitch_shift"})
    signatures = []
    for path in files:
        stat = path.stat()
        signatures.append((str(path), stat.st_size, stat.st_mtime_ns))
    key = json.dumps([1, RATE, plan.source_id, parameters, signatures], sort_keys=True)
    return hashlib.sha256(key.encode()).hexdigest()


def _is_cached(path: Path, frames: int) -> bool:
    if not path.is_file():
        return False
    try:
        info = sf.info(path)
        return info.frames == frames and info.samplerate == RATE and info.channels == 2 and info.subtype == "FLOAT"
    except (OSError, RuntimeError):
        return False


def _render_clip(
    database: Database, storage: Storage, models: ModelCatalog, project_id: str, plan: RenderPlan,
    clip: Clip, output_dir: Path,
) -> tuple[Path, bool]:
    key = _cache_key(clip, plan, models)
    cached = output_dir.parent / "cache" / f"{key}.wav"
    frames = clip.duration_ms * FRAMES_PER_MS
    if _is_cached(cached, frames):
        return cached, True

    cancel = cancel_event.get()
    with tempfile.TemporaryDirectory(dir=output_dir) as temporary:
        work = Path(temporary)
        samples, rate = read_audio(plan.inputs[clip.artifact_id], clip.start_ms, clip.end_ms)
        if clip.conversion:
            segment = work / "segment.wav"
            sf.write(segment, samples, rate, subtype="FLOAT")
            converted = convert_segment(database, storage, models, project_id, clip.conversion, segment, work)
            samples = _fit_segment(converted, RATE, 2, frames)
            rate = RATE
        samples = prepare_clip(samples, rate, clip, cancel)
        if cancel and cancel.is_set():
            raise InterruptedError("任务已取消")
        rendered = work / "rendered.wav"
        sf.write(rendered, samples, RATE, subtype="FLOAT")
        if _cache_key(clip, plan, models) != key:
            raise TimelineConflict("渲染期间音频素材或音色模型已更新，请重新渲染")
        cached.parent.mkdir(exist_ok=True)
        rendered.replace(cached)
    return cached, False


def run_timeline_job(
    database: Database, storage: Storage, models: ModelCatalog, project_id: str, job_id: str,
    request_data: dict, *, plan: RenderPlan,
) -> None:
    request = TimelineRender.model_validate(request_data)
    try:
        database.update_job(
            job_id, status="running", stage="rendering", progress=5,
            message="正在准备时间线片段", started_at=utc_now(),
        )
        load_timeline(database, project_id, request.revision)
        output_dir = storage.project_dir(project_id) / "timeline" / job_id
        output_dir.mkdir(parents=True, exist_ok=True)
        count = sum(len(track.clips) for track in plan.tracks)
        done = reused = 0
        cancel = cancel_event.get()
        rendered = []
        for track in plan.tracks:
            clips = []
            for clip in track.clips:
                if cancel and cancel.is_set():
                    raise InterruptedError("任务已取消")
                path, hit = _render_clip(database, storage, models, project_id, plan, clip, output_dir)
                clips.append((clip, path))
                reused += int(hit)
                done += 1
                database.update_job(job_id, progress=5 + 75 * done // count, message=f"已处理 {done}/{count} 个片段")
            rendered.append(RenderTrack(track, clips))

        database.update_job(job_id, progress=82, message="正在混音和导出音轨")
        mix, stems = mix_timeline(rendered, output_dir, request.start_ms, plan.end_ms, request.export_stems, cancel)
        outputs = {"mix": storage.describe_file(mix, project_id=project_id, kind="processed", media_type="audio/wav")}
        for track_id, path in stems.items():
            outputs[f"stem_{track_id}"] = storage.describe_file(
                path, project_id=project_id, kind="stem", media_type="audio/wav",
            )

        database.complete_job(
            job_id, outputs, message="时间线试听完成" if request.preview else "时间线导出完成",
            validate=lambda connection: current_snapshot(database, connection, project_id, request.revision),
            metrics_builder=lambda ids: {
                "revision": request.revision,
                "mix_artifact_id": ids["mix"],
                "stems": [{"track_id": key, "artifact_id": ids[f"stem_{key}"]} for key in stems],
                "reused_clips": reused,
            },
        )
    except (TimelineConflict, InterruptedError) as exc:
        database.update_job(job_id, status="cancelled", message=str(exc), finished_at=utc_now())
    except Exception as exc:
        logging.getLogger(__name__).exception("Timeline job %s failed", job_id)
        database.update_job(
            job_id, status="failed", message="时间线渲染失败", error_code="TIMELINE_RENDER_FAILED",
            error_message=str(exc), finished_at=utc_now(),
        )
