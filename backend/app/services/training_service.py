from __future__ import annotations

import logging
import shutil
import tempfile
from pathlib import Path

import soundfile as sf

from ..audio.studio import check_cancelled, quality, read_audio, restore, slice_ranges
from ..core.database import Database, utc_now
from ..core.storage import Storage
from ..engines.rvc import training
from ..engines.rvc.engine import RvcEngine
from ..model_management.download import ModelDownloadManager
from ..model_management.importer import publish_files
from ..schemas.training import TrainingCheckpoint, TrainingListenRequest, TrainingPrepareRequest, TrainingRunRequest


class TrainingConflict(ValueError):
    """The source, selected clips or requested training checkpoint no longer match."""


def _recording(database: Database, storage: Storage, project_id: str, artifact_id: str) -> dict:
    item = database.get_project_artifact(project_id, artifact_id)
    if not item or not storage.path_for_key(item["storage_key"]).is_file():
        raise LookupError("找不到本项目的训练音频，请重新选择")
    if item["kind"] in {"video", "subtitle", "model"}:
        raise ValueError("请选择可用于训练的音频产物")
    return item


def _task(database: Database, project_id: str, job_id: str, engine: str) -> dict:
    job = database.get_job(job_id)
    if not job or job["project_id"] != project_id or job["type"] != "training" or job["engine"] != engine:
        raise LookupError("找不到本项目对应的训练任务")
    source = database.get_source_artifact(project_id)
    if job["source_artifact_id"] != (source and source["id"]):
        raise TrainingConflict("项目原唱已更换，请重新准备训练素材")
    return job


def _root(storage: Storage, project_id: str, job_id: str) -> Path:
    # Completed checkpoints outlive the scheduler's per-job scratch directory.
    return storage.path_for_key(f"projects/{project_id}/rvc-checkpoints/{job_id}")


def validate_checkpoint(
    database: Database, storage: Storage, project_id: str, payload: TrainingCheckpoint,
) -> dict:
    job = _task(database, project_id, payload.training_job_id, "rvc-training")
    if isinstance(payload, TrainingListenRequest):
        _recording(database, storage, project_id, payload.artifact_id)
    root = _root(storage, project_id, job["id"])
    if not (root / str(payload.epoch) / "voice.pth").is_file() or not (root / "voice.index").is_file():
        raise LookupError("所选检查点或索引不存在，请选择已保存的轮次")
    return job


def validate_prepare(
    database: Database, storage: Storage, project_id: str, payload: TrainingPrepareRequest,
) -> dict:
    inputs = [_recording(database, storage, project_id, item) for item in payload.artifact_ids]
    return next((item for item in inputs if item["source_artifact_id"]), inputs[0])


def validate_run(database: Database, storage: Storage, project_id: str, request: TrainingRunRequest) -> dict:
    prepared = _task(database, project_id, request.prepare_job_id, "rvc-prepare")
    if prepared["status"] != "completed":
        raise TrainingConflict("请等待训练素材准备完成")
    available = {clip["artifact_id"] for clip in prepared["metrics"]["clips"]}
    if not available.issuperset(request.clip_ids):
        raise TrainingConflict("所选切片来自不同的素材准备任务")
    for clip in request.clip_ids:
        _recording(database, storage, project_id, clip)
    if request.resume_job_id:
        previous = _task(database, project_id, request.resume_job_id, "rvc-training")
        if previous["status"] in {"queued", "running"}:
            raise TrainingConflict("请先停止或等待原训练任务完成")
        metrics = previous["metrics"] or {}
        if (metrics.get("prepare_job_id") != request.prepare_job_id
                or set(metrics.get("clip_ids", [])) != set(request.clip_ids)):
            raise TrainingConflict("续训需要使用原训练任务选定的切片")
        request.clip_ids = metrics["clip_ids"]
        root = _root(storage, project_id, previous["id"])
        if request.resume_epoch is None:
            # A crash can land between the atomic directory rename and the next DB update.
            saved = (int(path.parent.name) for path in root.glob("*/state.pt") if path.parent.name.isdecimal())
            request.resume_epoch = max(saved, default=None)
        if request.resume_epoch is None or not (root / str(request.resume_epoch) / "state.pt").is_file():
            raise LookupError("指定轮次没有可恢复的训练检查点")
        if request.epochs <= request.resume_epoch:
            raise ValueError("目标总轮数必须大于续训轮次")
    return prepared


def _prepare(database: Database, storage: Storage, project_id: str, job_id: str, options: dict, work: Path) -> None:
    clips = {}
    outputs = {}
    recording_ids = options["artifact_ids"]
    for number, recording_id in enumerate(recording_ids, 1):
        check_cancelled()
        item = _recording(database, storage, project_id, recording_id)
        samples, rate = read_audio(storage.path_for_key(item["storage_key"]))
        samples, rate = restore(samples, rate, options)
        ranges = slice_ranges(samples, rate, {
            "threshold_db": -40, "min_silence_ms": options["min_silence_ms"], "min_clip_ms": 350,
            "padding_ms": 50, "max_clip_ms": options["max_clip_ms"],
        })
        for start, end in ranges:
            check_cancelled()
            audio = samples[start:end]
            score = quality(audio, rate)
            key = f"clip_{len(outputs) + 1:04d}"
            path = work / f"{key}.wav"
            sf.write(path, audio, rate, subtype="PCM_24")
            outputs[key] = storage.describe_file(path, project_id=project_id, kind="slice")
            clips[key] = {
                "recording_artifact_id": recording_id, "start_ms": round(1000 * start / rate),
                "end_ms": round(1000 * end / rate), "duration_ms": outputs[key]["duration_ms"],
                "score": score["score"], "reasons": score["reasons"],
            }
        database.update_job(job_id, progress=95 * number // len(recording_ids),
                            message=f"已处理 {number}/{len(recording_ids)} 条录音，切片 {len(outputs)} 个")
    if not outputs:
        raise ValueError("没有足够长的有效声音片段，请检查录音和静音参数")
    database.complete_job(
        job_id, outputs, "训练素材准备完成",
        metrics_builder=lambda ids: {
            **options, "clips": [{**clip, "artifact_id": ids[key]} for key, clip in clips.items()],
        },
    )


def _train(
    database: Database, storage: Storage, engine: RvcEngine, project_id: str, job_id: str, options: dict, work: Path,
) -> None:
    paths = []
    for clip in options["clip_ids"]:
        check_cancelled()
        artifact = _recording(database, storage, project_id, clip)
        path = storage.path_for_key(artifact["storage_key"])
        if artifact["sha256"] and Storage.sha256(path) != artifact["sha256"]:
            raise TrainingConflict("训练切片已修改，请重新准备素材")
        paths.append(path)
    request = {**options, "job_id": job_id}
    if options["resume_job_id"]:
        previous = _root(storage, project_id, options["resume_job_id"])
        request["resume_path"] = str(previous / str(options["resume_epoch"]) / "state.pt")

    def report(snapshot: dict) -> None:
        database.update_job(
            job_id, progress=snapshot["progress"], message=snapshot["message"],
            metrics={**options, **snapshot["metrics"]},
        )

    root = _root(storage, project_id, job_id)
    with tempfile.TemporaryDirectory(dir=work) as temporary:
        metrics = training.train(engine, Path(temporary), root, request, paths, report)
    database.complete_job(job_id, {}, "RVC 训练完成", metrics={**options, **metrics})


def _model_file(storage: Storage, path: Path) -> dict:
    return {
        "kind": "model", "filename": path.name, "media_type": "application/octet-stream",
        "storage_key": storage.key_for_path(path), "size_bytes": path.stat().st_size, "sha256": Storage.sha256(path),
    }


def _export(
    database: Database, storage: Storage, engine: RvcEngine, project_id: str, job_id: str,
    options: dict, work: Path, downloads: ModelDownloadManager,
) -> None:
    name, epoch, training_id = options["name"], options["epoch"], options["training_job_id"]
    root = _root(storage, project_id, training_id)
    with tempfile.TemporaryDirectory(dir=work) as temp:
        training.validate_checkpoint(engine, Path(temp), root, training_id, epoch)
    check_cancelled()
    database.update_job(job_id, progress=50, message="校验通过，正在导出权重与索引")
    # Keep the downloadable project copy independent of library removal and project deletion.
    voice = shutil.copyfile(root / str(epoch) / "voice.pth", work / f"{name}.pth")
    index = shutil.copyfile(root / "voice.index", work / f"{name}.index")
    outputs = {"pth_artifact_id": _model_file(storage, voice), "index_artifact_id": _model_file(storage, index)}
    target = engine.model_root / f"training-{job_id}"
    with tempfile.TemporaryDirectory(dir=engine.model_root, prefix=".training-") as temporary:
        staged = {shutil.copyfile(path, Path(temporary) / path.name): target / path.name for path in (index, voice)}
        with downloads.edit_files("rvc"), publish_files(staged):
            check_cancelled()
            relative = (target / voice.name).relative_to(engine.model_root).as_posix()
            installed = next((item for item in engine.list_models() if relative in item["files"]), None)
            if not installed or not installed["index_model_id"]:
                raise ValueError("训练音色未成功关联索引")
            database.complete_job(job_id, outputs, "RVC 音色已入库", metrics={
                **options, "voice_model_id": installed["id"], "index_model_id": installed["index_model_id"],
            })
            if database.get_job(job_id)["status"] != "completed":
                raise InterruptedError("音色导出已取消")


def run_training_job(
    database: Database, storage: Storage, engine: RvcEngine, project_id: str, job_id: str,
    options: dict, *, downloads: ModelDownloadManager,
) -> None:
    job = database.get_job(job_id)
    action = job["engine"]
    try:
        metrics = options.copy()
        if action == "rvc-training":
            metrics.update(epoch=0, losses=[], checkpoints=[], eta_seconds=None, vram_mb=None)
        stage = {"rvc-prepare": "slicing", "rvc-listen": "converting", "rvc-export": "exporting"}.get(action, "training")
        database.update_job(job_id, status="running", stage=stage, progress=1, message="正在准备 RVC 任务",
                            metrics=metrics, started_at=utc_now())
        check_cancelled()
        work = storage.project_dir(project_id) / "training" / job_id
        work.mkdir(parents=True, exist_ok=True)
        if action == "rvc-prepare":
            _prepare(database, storage, project_id, job_id, options, work)
        elif action == "rvc-training":
            _train(database, storage, engine, project_id, job_id, options, work)
        elif action == "rvc-listen":
            item = _recording(database, storage, project_id, options["artifact_id"])
            root = _root(storage, project_id, options["training_job_id"])
            output = training.listen(engine, work, root, options["epoch"], storage.path_for_key(item["storage_key"]))
            artifact = storage.describe_file(output, project_id=project_id, kind="processed")
            database.complete_job(job_id, {"audio_artifact_id": artifact}, "检查点试听完成", metrics=options)
        elif action == "rvc-export":
            _export(database, storage, engine, project_id, job_id, options, work, downloads)
    except InterruptedError as exc:
        database.update_job(job_id, status="cancelled", message=str(exc), finished_at=utc_now())
    except Exception as exc:
        logging.getLogger(__name__).exception("RVC task %s failed", job_id)
        database.update_job(job_id, status="failed", message="RVC 任务失败", error_code="RVC_TRAINING_FAILED",
                            error_message=str(exc), finished_at=utc_now())
