from __future__ import annotations

import asyncio
import os
from pathlib import Path

from fastapi import UploadFile

from ..core.database import Database
from ..core.settings import ALLOWED_AUDIO_SUFFIXES
from ..core.storage import Storage
from ..jobs.scheduler import JobScheduler


async def save_audio(database: Database, storage: Storage, project_id: str, file: UploadFile, kind: str) -> dict:
    values = await storage.save_upload(project_id, file, kind=kind)
    try:
        return await asyncio.to_thread(database.create_artifact, project_id, values)
    except Exception:
        await asyncio.to_thread(storage.path_for_key(values["storage_key"]).unlink, missing_ok=True)
        raise


def cleanup_preview_cache(database: Database, storage: Storage, scheduler: JobScheduler) -> dict:
    deleted_files = freed_bytes = 0
    previews, finished, busy_projects = database.preview_cleanup_snapshot()
    active = scheduler.active_jobs()
    busy_projects.update(active.values())
    registered = {row["storage_key"] for row in previews}
    for folder in (storage.root / "projects").glob("*/preview"):
        if not folder.is_dir() or folder.resolve() != folder or folder.parent.name.startswith("."):
            continue
        for directory, _, files in os.walk(folder, topdown=False):
            path = Path(directory)
            if path.resolve() != path:
                continue
            job_id = path.relative_to(folder).parts[0] if path != folder else None
            if job_id in active or (job_id is None and folder.parent.name in busy_projects):
                continue
            for name in files:
                item = path / name
                if item.is_symlink():
                    continue
                if item.relative_to(storage.root).as_posix() not in registered:
                    if job_id is None and item.suffix.lower() not in ALLOWED_AUDIO_SUFFIXES:
                        continue
                    if job_id is not None and job_id not in finished:
                        continue
                try:
                    size = item.stat().st_size
                    item.unlink()
                except OSError:
                    continue
                deleted_files += 1
                freed_bytes += size
            if job_id in finished:
                try:
                    path.rmdir()
                except OSError:
                    pass
    missing = [row["id"] for row in previews if not storage.path_for_key(row["storage_key"]).is_file()]
    if missing:
        database.remove_preview_records(missing)
    return {
        "deleted_files": deleted_files,
        "freed_bytes": freed_bytes,
        "freed_mb": round(freed_bytes / (1024 * 1024), 2),
    }
