from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .database import Database


class TimelineConflict(ValueError):
    """The requested snapshot is no longer current."""


def initialize_timeline(connection: sqlite3.Connection) -> None:
    connection.execute(
        """CREATE TABLE IF NOT EXISTS timeline_versions (
               project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
               revision INTEGER NOT NULL,
               source_artifact_id TEXT,
               undo_revision INTEGER,
               tracks_json TEXT NOT NULL,
               PRIMARY KEY (project_id, revision)
           )"""
    )


@dataclass(frozen=True)
class Snapshot:
    revision: int
    source_id: str | None
    undo_revision: int | None = None
    tracks_json: str = "[]"
    rebased: bool = False

    def state(self) -> dict:
        return {"revision": self.revision, "tracks": json.loads(self.tracks_json)}


def _after_source_change(connection: sqlite3.Connection, row: sqlite3.Row, source_id: str | None) -> Snapshot:
    # Keep independently uploaded references and speech, but start a fresh undo chain.
    reusable = {item[0] for item in connection.execute(
        "SELECT id FROM artifacts WHERE project_id=? AND kind IN ('reference','tts')", (row["project_id"],),
    )}
    tracks = []
    for track in json.loads(row["tracks_json"]):
        clips = [clip for clip in track["clips"] if clip["artifact_id"] in reusable]
        if clips or not track["clips"]:
            tracks.append({**track, "clips": clips})
    changes = connection.execute(
        """SELECT COUNT(*) FROM artifacts WHERE project_id=? AND kind='source'
           AND rowid > COALESCE((SELECT rowid FROM artifacts WHERE id=?), 0)""",
        (row["project_id"], row["source_artifact_id"]),
    ).fetchone()[0]
    return Snapshot(row["revision"] + max(1, changes), source_id, tracks_json=json.dumps(tracks), rebased=True)


def current_snapshot(
    database: Database, connection: sqlite3.Connection, project_id: str, revision: int | None = None,
) -> Snapshot:
    database._require_project(connection, project_id)
    source_id = database._source_id(connection, project_id)
    row = connection.execute(
        """SELECT * FROM timeline_versions WHERE project_id=? ORDER BY revision DESC LIMIT 1""",
        (project_id,),
    ).fetchone()
    if not row:
        snapshot = Snapshot(0, source_id)
    elif row["source_artifact_id"] != source_id:
        snapshot = _after_source_change(connection, row, source_id)
    else:
        snapshot = Snapshot(row["revision"], source_id, row["undo_revision"], row["tracks_json"])
    if revision is not None and snapshot.revision != revision:
        raise TimelineConflict("时间线已更新，请刷新后重试")
    return snapshot


def load_timeline(database: Database, project_id: str, revision: int | None = None) -> Snapshot:
    with database.connection() as connection:
        connection.execute("BEGIN")
        return current_snapshot(database, connection, project_id, revision)


def _append(connection: sqlite3.Connection, project_id: str, snapshot: Snapshot) -> dict:
    connection.execute(
        """INSERT INTO timeline_versions (project_id, revision, source_artifact_id, undo_revision, tracks_json)
           VALUES (?, ?, ?, ?, ?)""",
        (project_id, snapshot.revision, snapshot.source_id, snapshot.undo_revision, snapshot.tracks_json),
    )
    return snapshot.state()


def save_timeline(database: Database, project_id: str, previous: Snapshot, tracks: list[dict]) -> dict:
    tracks_json = json.dumps(tracks, ensure_ascii=False)
    with database.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        current = current_snapshot(database, connection, project_id, previous.revision)
        if current.source_id != previous.source_id:
            raise TimelineConflict("原唱已替换，请刷新后重试")
        if current.rebased:
            _append(connection, project_id, current)
        updated = Snapshot(current.revision + 1, current.source_id, current.revision, tracks_json)
        return _append(connection, project_id, updated)


def undo_timeline(database: Database, project_id: str, revision: int) -> dict:
    with database.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        current = current_snapshot(database, connection, project_id, revision)
        if current.undo_revision is None:
            raise TimelineConflict("时间线没有可撤销的修改")
        restored = Snapshot(revision + 1, current.source_id)
        if current.undo_revision:
            row = connection.execute(
                """SELECT undo_revision, tracks_json FROM timeline_versions
                   WHERE project_id=? AND revision=? AND source_artifact_id IS ?""",
                (project_id, current.undo_revision, current.source_id),
            ).fetchone()
            if not row:
                raise TimelineConflict("找不到上一个时间线版本")
            restored = Snapshot(revision + 1, current.source_id, row["undo_revision"], row["tracks_json"])
        return _append(connection, project_id, restored)
