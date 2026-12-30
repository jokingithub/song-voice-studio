from __future__ import annotations

import json
import sqlite3

from ..schemas.script import ScriptState
from .database import Database


class ScriptConflict(ValueError):
    pass


def initialize_script(connection: sqlite3.Connection) -> None:
    connection.execute(
        """CREATE TABLE IF NOT EXISTS scripts (
               project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
               revision INTEGER NOT NULL,
               source_artifact_id TEXT,
               content_json TEXT NOT NULL
           )"""
    )


def _current_revision(connection: sqlite3.Connection, project_id: str, row: sqlite3.Row | None) -> int:
    if row is None:
        return 0
    if row["source_artifact_id"] == Database._source_id(connection, project_id):
        return row["revision"]
    # Multiple replacements before the next save must each invalidate older views.
    changes = connection.execute(
        """SELECT COUNT(*) FROM artifacts WHERE project_id=? AND kind='source'
           AND rowid > COALESCE((SELECT rowid FROM artifacts WHERE id=?), 0)""",
        (project_id, row["source_artifact_id"]),
    ).fetchone()[0]
    return row["revision"] + max(1, changes)


def check_revision(connection: sqlite3.Connection, project_id: str, revision: int) -> None:
    row = connection.execute(
        "SELECT revision, source_artifact_id FROM scripts WHERE project_id=?", (project_id,)
    ).fetchone()
    if revision != _current_revision(connection, project_id, row):
        raise ScriptConflict("台本已更新，请刷新后重试")


def read_script(connection: sqlite3.Connection, project_id: str, revision: int | None = None) -> ScriptState:
    Database._require_project(connection, project_id)
    row = connection.execute("SELECT * FROM scripts WHERE project_id=?", (project_id,)).fetchone()
    current = _current_revision(connection, project_id, row)
    if revision is not None and revision != current:
        raise ScriptConflict("台本已更新，请刷新后重试")
    if not row:
        return ScriptState()
    document = ScriptState(revision=current, **json.loads(row["content_json"]))
    if current != row["revision"]:
        # Preserve manual timing and corrections across source replacement. Only
        # independent voice references and TTS clips can survive that boundary.
        reusable = {item[0] for item in connection.execute(
            "SELECT id FROM artifacts WHERE project_id=? AND kind IN ('reference','tts')", (project_id,)
        )}
        document.roles = [role for role in document.roles if role.prompt_artifact_id in reusable]
        document.video_artifact_id = None
        if document.background_artifact_id not in reusable:
            document.background_artifact_id = None
        for line in document.lines:
            line.versions.clear()
            line.selected_artifact_id = None
    return document


def get_media(connection: sqlite3.Connection, project_id: str, artifact_id: str, *, video: bool = False) -> dict:
    row = connection.execute(
        "SELECT * FROM artifacts WHERE project_id=? AND id=?", (project_id, artifact_id)
    ).fetchone()
    if not row:
        raise LookupError("找不到该项目的素材")
    if video and row["kind"] != "video":
        raise ValueError("请选择视频素材")
    if not video and row["kind"] in {"video", "subtitle", "model", "preview"}:
        raise ValueError("请选择可保存的音频素材")
    if row["kind"] not in {"reference", "tts"} and row["source_artifact_id"] != Database._source_id(connection, project_id):
        raise ScriptConflict("素材来自已替换的源音频，请重新选择")
    return dict(row)


def _check_references(connection: sqlite3.Connection, project_id: str, document: ScriptState) -> None:
    if document.video_artifact_id:
        get_media(connection, project_id, document.video_artifact_id, video=True)
    if document.background_artifact_id:
        get_media(connection, project_id, document.background_artifact_id)
    for role in document.roles:
        prompt = get_media(connection, project_id, role.prompt_artifact_id)
        if (prompt["duration_ms"] or 0) > 30_000:
            raise ValueError(f"{role.name} 的参考音频超过了 30 秒")
    if any(line.versions for line in document.lines):
        # Check the producing job as well as the file. A different sentence's take
        # must not accidentally become this sentence's selected version.
        takes = {}
        for row in connection.execute(
            """SELECT metrics_json FROM jobs WHERE project_id=? AND job_type='dubbing'
               AND engine='cosyvoice' AND status='completed' AND source_artifact_id IS ?""",
            (project_id, Database._source_id(connection, project_id)),
        ):
            metrics = json.loads(row[0])
            takes[metrics["audio_artifact_id"]] = metrics["line_id"]
        for line in document.lines:
            for take in line.versions:
                if takes.get(take) != line.id:
                    get_media(connection, project_id, take)
                    raise ValueError("配音版本与台词不匹配")


def save_script(database: Database, project_id: str, document: ScriptState) -> ScriptState:
    content = document.model_dump_json(exclude={"revision"})
    with database.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        database._require_project(connection, project_id)
        check_revision(connection, project_id, document.revision)
        _check_references(connection, project_id, document)
        revision = document.revision + 1
        connection.execute(
            """INSERT INTO scripts (project_id, revision, source_artifact_id, content_json) VALUES (?, ?, ?, ?)
               ON CONFLICT (project_id) DO UPDATE SET revision=excluded.revision,
               source_artifact_id=excluded.source_artifact_id, content_json=excluded.content_json""",
            (project_id, revision, database._source_id(connection, project_id), content),
        )
    return document.model_copy(update={"revision": revision})
