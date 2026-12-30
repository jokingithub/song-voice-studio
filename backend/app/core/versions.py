from __future__ import annotations

import json
import sqlite3
import uuid
from dataclasses import dataclass

from .database import Database, utc_now


class VersionConflict(ValueError):
    """The project has advanced past the requested edit or version."""


def _snapshot(row: sqlite3.Row) -> dict:
    values = dict(row)
    values["conversion"] = json.loads(values.pop("conversion_json"))
    values["mix"] = json.loads(values.pop("mix_json"))
    values.pop("stem_id", None)
    values.pop("edit_job_id", None)
    return values


def list_presets(database: Database) -> list[dict]:
    with database.connection() as connection:
        return [_snapshot(row) for row in connection.execute("SELECT * FROM song_presets ORDER BY rowid DESC")]


def create_preset(database: Database, name: str, conversion: dict, mix: dict) -> dict:
    preset_id = uuid.uuid4().hex
    created_at = utc_now()
    with database.connection() as connection:
        connection.execute(
            "INSERT INTO song_presets (id, name, conversion_json, mix_json, created_at) VALUES (?, ?, ?, ?, ?)",
            (preset_id, name, json.dumps(conversion), json.dumps(mix), created_at),
        )
    return {"id": preset_id, "name": name, "conversion": conversion, "mix": mix, "created_at": created_at}


def delete_preset(database: Database, preset_id: str) -> bool:
    with database.connection() as connection:
        return connection.execute("DELETE FROM song_presets WHERE id=?", (preset_id,)).rowcount > 0


@dataclass(frozen=True)
class VocalSelection:
    project_id: str
    source_id: str
    stem_id: str
    vocal_id: str
    version_id: str | None


def current_selection(connection: sqlite3.Connection, project_id: str) -> VocalSelection | None:
    Database._require_project(connection, project_id)
    source_id = Database._source_id(connection, project_id)
    stem = connection.execute(
        """SELECT id, rowid FROM artifacts WHERE project_id=? AND source_artifact_id=? AND kind='vocals'
           ORDER BY rowid DESC LIMIT 1""", (project_id, source_id),
    ).fetchone()
    if not stem:
        return None
    selected = connection.execute(
        """SELECT v.id, v.vocal_artifact_id FROM active_song_versions a
           JOIN song_versions v ON v.id=a.version_id WHERE a.project_id=? AND v.stem_id=?""",
        (project_id, stem["id"]),
    ).fetchone()
    if selected:
        return VocalSelection(project_id, source_id, stem["id"], selected["vocal_artifact_id"], selected["id"])
    latest = connection.execute(
        """SELECT id FROM artifacts WHERE project_id=? AND source_artifact_id=? AND kind='converted_vocal'
           AND rowid>? ORDER BY rowid DESC LIMIT 1""", (project_id, source_id, stem["rowid"]),
    ).fetchone()
    return VocalSelection(project_id, source_id, stem["id"], latest[0] if latest else stem["id"], None)


def require_selection(connection: sqlite3.Connection, project_id: str) -> VocalSelection:
    selection = current_selection(connection, project_id)
    if not selection:
        raise VersionConflict("请先分离当前原唱的人声")
    return selection


def list_versions(database: Database, project_id: str) -> dict:
    with database.connection() as connection:
        connection.execute("BEGIN")
        selection = current_selection(connection, project_id)
        if not selection:
            return {"items": [], "active_version_id": None}
        rows = connection.execute(
            "SELECT * FROM song_versions WHERE project_id=? AND stem_id=? ORDER BY rowid DESC",
            (project_id, selection.stem_id),
        )
        return {"items": [_snapshot(row) for row in rows], "active_version_id": selection.version_id}


def _activate(connection: sqlite3.Connection, current: VocalSelection, version: dict) -> None:
    changed = current.vocal_id != version["vocal_artifact_id"]
    connection.execute(
        """INSERT INTO active_song_versions (project_id, version_id, track_changed_at) VALUES (?, ?, ?)
           ON CONFLICT(project_id) DO UPDATE SET version_id=excluded.version_id,
           track_changed_at=COALESCE(excluded.track_changed_at, active_song_versions.track_changed_at)""",
        (current.project_id, version["id"], utc_now() if changed else None),
    )
    if changed:
        status = "separated" if current.stem_id == version["vocal_artifact_id"] else "converted"
        connection.execute("UPDATE projects SET status=? WHERE id=?", (status, current.project_id))


def insert_version(
    connection: sqlite3.Connection, current: VocalSelection, *, name: str, conversion: dict, mix: dict,
    vocal_artifact_id: str, parent_version_id: str | None, edit_job_id: str | None = None,
) -> dict:
    version_id = uuid.uuid4().hex
    connection.execute(
        """INSERT INTO song_versions (
               id, project_id, source_artifact_id, stem_id, vocal_artifact_id, parent_version_id,
               edit_job_id, name, conversion_json, mix_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (version_id, current.project_id, current.source_id, current.stem_id, vocal_artifact_id,
         parent_version_id, edit_job_id, name, json.dumps(conversion), json.dumps(mix), utc_now()),
    )
    version = _snapshot(connection.execute("SELECT * FROM song_versions WHERE id=?", (version_id,)).fetchone())
    _activate(connection, current, version)
    return version


def save_version(database: Database, project_id: str, *, name: str, conversion: dict, mix: dict,
                 vocal_artifact_id: str | None) -> dict:
    with database.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        current = require_selection(connection, project_id)
        vocal_id = vocal_artifact_id or current.vocal_id
        if vocal_id != current.stem_id and not connection.execute(
            """SELECT 1 FROM artifacts WHERE project_id=? AND source_artifact_id=? AND id=?
               AND kind='converted_vocal' AND rowid > (SELECT rowid FROM artifacts WHERE id=?)""",
            (project_id, current.source_id, vocal_id, current.stem_id),
        ).fetchone():
            raise VersionConflict("版本必须使用本次分离的人声或对应变声结果")
        reference_id = conversion.get("reference_artifact_id")
        if reference_id and not connection.execute(
            "SELECT 1 FROM artifacts WHERE project_id=? AND id=? AND kind='reference'", (project_id, reference_id),
        ).fetchone():
            raise ValueError("请重新选择本项目的参考音频")
        return insert_version(
            connection, current, name=name, conversion=conversion, mix=mix,
            vocal_artifact_id=vocal_id, parent_version_id=current.version_id,
        )


def restore_version(database: Database, project_id: str, version_id: str) -> dict:
    with database.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = connection.execute(
            "SELECT * FROM song_versions WHERE project_id=? AND id=?", (project_id, version_id),
        ).fetchone()
        if not row:
            raise LookupError("项目版本不存在")
        current = require_selection(connection, project_id)
        if row["stem_id"] != current.stem_id:
            raise VersionConflict("项目音轨已更换，请选择当前音轨的版本")
        version = _snapshot(row)
        _activate(connection, current, version)
        return version


def applied_version(connection: sqlite3.Connection, project_id: str, job_id: str) -> dict | None:
    row = connection.execute(
        "SELECT * FROM song_versions WHERE project_id=? AND edit_job_id=?", (project_id, job_id),
    ).fetchone()
    return _snapshot(row) if row else None
