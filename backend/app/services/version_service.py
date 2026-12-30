from __future__ import annotations

import os
import shutil
import uuid
from contextlib import suppress
from pathlib import Path

from ..core.database import Database
from ..core.storage import Storage
from ..core.versions import VersionConflict, applied_version, insert_version, require_selection
from ..schemas.conversion import ConversionSettings
from ..schemas.mixing import MixSettings
from ..schemas.versions import ApplyEditRequest


def _copy_preview(source: Path, target: Path) -> None:
    # Rendered files are immutable. A hard link keeps the saved take independent
    # from cache cleanup without duplicating a whole song on the same volume.
    try:
        os.link(source, target)
    except OSError:
        shutil.copyfile(source, target)


def apply_edit(
    database: Database, storage: Storage, project_id: str, job_id: str, payload: ApplyEditRequest,
) -> dict:
    job = database.get_job(job_id)
    if not job or job["project_id"] != project_id or job["engine"] != "edit-preview":
        raise LookupError("找不到当前项目的局部重做任务")
    if job["status"] != "completed":
        raise VersionConflict("请先完成局部重做试听")
    with database.connection() as connection:
        existing = applied_version(connection, project_id, job_id)
        if existing:
            return existing

    metrics = job["metrics"]
    preview = database.get_project_artifact(project_id, metrics["preview_artifact_id"])
    if not preview or preview["kind"] != "preview":
        raise VersionConflict("音轨已更新或试听已清理，请重新试听")
    source = storage.path_for_key(preview["storage_key"])
    tracks = database.list_artifacts(project_id, include_history=True)
    base = next((item for item in tracks if item["id"] == metrics["base_artifact_id"]), None)
    if not base:
        raise VersionConflict("基准人声已变化，请重新试听")

    target = storage.conversion_dir(project_id) / uuid.uuid4().hex / "local_edit.wav"
    target.parent.mkdir()
    saved = False
    try:
        _copy_preview(source, target)
        values = storage.describe_file(
            target, project_id=project_id, kind="converted_vocal", media_type="audio/wav", checksum=preview["sha256"],
        )
        with database.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            existing = applied_version(connection, project_id, job_id)
            if existing:
                return existing
            current = require_selection(connection, project_id)
            if current.vocal_id != base["id"] or current.stem_id != metrics["vocal_artifact_id"]:
                raise VersionConflict("人声音轨已变化，请重新试听")
            if not connection.execute("SELECT 1 FROM artifacts WHERE id=?", (preview["id"],)).fetchone():
                raise VersionConflict("试听已清理，请重新试听")

            mix = (payload.mix or MixSettings()).model_dump()
            parent_id = current.version_id
            if parent_id is None:
                # The first local edit must also be undoable on older projects.
                previous = {"engine": "seedvc", **(base.get("conversion") or {})}
                parent = insert_version(
                    connection, current, name="局部重做前",
                    conversion=ConversionSettings.model_validate(previous).model_dump(),
                    mix=mix, vocal_artifact_id=base["id"], parent_version_id=None,
                )
                parent_id = parent["id"]
            artifact = database._insert_artifact(connection, project_id, values, current.source_id)
            version = insert_version(
                connection, current, name=payload.name, conversion=metrics["conversion"], mix=mix,
                vocal_artifact_id=artifact["id"], parent_version_id=parent_id, edit_job_id=job_id,
            )
        saved = True
        return version
    except FileNotFoundError as exc:
        raise VersionConflict("试听文件已清理，请重新试听") from exc
    finally:
        if not saved:
            target.unlink(missing_ok=True)
            with suppress(OSError):
                target.parent.rmdir()
