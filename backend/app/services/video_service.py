from __future__ import annotations

from pathlib import Path

from ..audio.video import extract_audio, video_duration
from ..core.database import Database, utc_now
from ..core.storage import Storage
from ..engines.separator.engine import AudioSeparatorEngine


def describe_media(storage: Storage, path: Path, duration_ms: int | None = None) -> dict:
    media_type = {".mp4": "video/mp4", ".mkv": "video/x-matroska", ".srt": "application/x-subrip"}[path.suffix]
    return {
        "kind": "subtitle" if path.suffix == ".srt" else "video",
        "filename": path.name, "media_type": media_type, "duration_ms": duration_ms,
        "storage_key": storage.key_for_path(path), "size_bytes": path.stat().st_size, "sha256": storage.sha256(path),
    }


def run_video_import(
    database: Database, storage: Storage, engine: AudioSeparatorEngine, project_id: str, job_id: str, request_data: dict,
) -> None:
    database.update_job(
        job_id, status="running", stage="validating", progress=5, started_at=utc_now(), message="正在读取视频音轨",
    )
    directory = storage.project_dir(project_id) / "video" / job_id
    directory.mkdir(parents=True)
    staged = Path(request_data["path"])
    video = staged.replace(directory / f"original{staged.suffix}")
    duration = video_duration(video)
    audio = directory / "audio.wav"
    extract_audio(video, audio, duration)
    database.update_job(job_id, stage="separating", progress=25, message="正在分离对白与背景声")
    available = {model["id"] for model in engine.list_models()}
    model = "bs-roformer" if "bs-roformer" in available else "uvr-mdx-net-inst-hq-5"
    stems = engine.separate(audio, directory, model_id=model, denoise=False, dereverb=False)
    database.update_job(job_id, progress=90, message="正在保存视频与音轨")
    outputs = {
        "video_artifact_id": describe_media(storage, video, duration),
        "audio_artifact_id": storage.describe_file(audio, project_id=project_id, kind="processed"),
        "dialogue_artifact_id": storage.describe_file(stems["vocals"], project_id=project_id, kind="stem", filename="dialogue.wav"),
        "background_artifact_id": storage.describe_file(stems["instrumental"], project_id=project_id, kind="stem", filename="background.wav"),
    }
    database.complete_job(job_id, outputs, "视频和对白提取完成", metrics={"duration_ms": duration})
