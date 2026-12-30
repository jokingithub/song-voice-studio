from __future__ import annotations

import json
import os
import sqlite3
import uuid
from collections.abc import Callable
from contextlib import contextmanager, nullcontext
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from .batches import initialize_batches, recover_batches
from .processes import is_process_alive


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Database:
    def __init__(self, path: Path) -> None:
        self.path = path

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.path, timeout=30)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        try:
            yield connection
            connection.commit()
        finally:
            connection.close()

    def initialize(self) -> None:
        from .script import initialize_script
        from .timeline import initialize_timeline

        with self.connection() as connection:
            connection.execute("PRAGMA journal_mode = WAL")
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    mode TEXT NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS artifacts (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    kind TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    media_type TEXT NOT NULL,
                    storage_key TEXT NOT NULL,
                    duration_ms INTEGER,
                    sample_rate INTEGER,
                    channels INTEGER,
                    size_bytes INTEGER,
                    sha256 TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    job_type TEXT NOT NULL,
                    status TEXT NOT NULL,
                    stage TEXT NOT NULL,
                    engine TEXT,
                    progress INTEGER NOT NULL,
                    message TEXT,
                    error_code TEXT,
                    error_message TEXT,
                    metrics_json TEXT,
                    created_at TEXT NOT NULL,
                    started_at TEXT,
                    finished_at TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_artifacts_kind_time ON artifacts(project_id, kind, created_at);
                CREATE INDEX IF NOT EXISTS idx_artifacts_time ON artifacts(project_id, created_at);
                CREATE INDEX IF NOT EXISTS idx_projects_time ON projects(created_at);
                CREATE INDEX IF NOT EXISTS idx_jobs_project_id ON jobs(project_id);
                CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, created_at);

                CREATE TABLE IF NOT EXISTS song_presets (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    conversion_json TEXT NOT NULL,
                    mix_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS song_versions (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    source_artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
                    stem_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
                    vocal_artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
                    parent_version_id TEXT REFERENCES song_versions(id) ON DELETE SET NULL,
                    edit_job_id TEXT UNIQUE REFERENCES jobs(id) ON DELETE SET NULL,
                    name TEXT NOT NULL,
                    conversion_json TEXT NOT NULL,
                    mix_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_song_versions_stem ON song_versions(project_id, stem_id);

                CREATE TABLE IF NOT EXISTS active_song_versions (
                    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
                    version_id TEXT NOT NULL REFERENCES song_versions(id) ON DELETE CASCADE,
                    track_changed_at TEXT
                );
                """
            )
            connection.execute("BEGIN IMMEDIATE")
            columns = {row[1] for row in connection.execute("PRAGMA table_info(artifacts)")}
            if "source_artifact_id" not in columns:
                connection.execute("ALTER TABLE artifacts ADD COLUMN source_artifact_id TEXT")
                # Older installations only recorded creation order. Use the source in
                # effect at that time, keeping independent references and TTS reusable.
                connection.execute(
                    """UPDATE artifacts AS a SET source_artifact_id = (
                           SELECT s.id FROM artifacts AS s WHERE s.project_id = a.project_id
                           AND s.kind = 'source' AND (s.created_at, s.rowid) <= (a.created_at, a.rowid)
                           ORDER BY s.created_at DESC, s.rowid DESC LIMIT 1
                       ) WHERE kind NOT IN ('reference', 'tts', 'model')"""
                )
                connection.execute(
                    """UPDATE projects SET status = 'draft' WHERE mode = 'song_conversion'
                       AND (SELECT kind FROM artifacts WHERE project_id = projects.id
                            AND kind IN ('source','vocals','converted_vocal','mix')
                            ORDER BY created_at DESC, rowid DESC LIMIT 1) = 'source'"""
                )
            job_columns = {row[1] for row in connection.execute("PRAGMA table_info(jobs)")}
            if "source_artifact_id" not in job_columns:
                connection.execute("ALTER TABLE jobs ADD COLUMN source_artifact_id TEXT")
            if "owner_pid" not in job_columns:
                connection.execute("ALTER TABLE jobs ADD COLUMN owner_pid INTEGER")
            initialize_batches(connection)
            initialize_script(connection)
            initialize_timeline(connection)

    def recover_interrupted_jobs(self) -> None:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            owners = connection.execute(
                "SELECT DISTINCT owner_pid FROM jobs WHERE status IN ('queued', 'running')"
            ).fetchall()
            for row in owners:
                pid = row[0]
                if pid and pid != os.getpid() and is_process_alive(pid):
                    continue
                connection.execute(
                    """UPDATE jobs SET status='failed', error_code='JOB_INTERRUPTED',
                       message='任务因服务退出而中断', error_message='服务已重启，请重新提交任务', finished_at=?
                       WHERE status IN ('queued', 'running') AND owner_pid IS ?""",
                    (utc_now(), pid),
                )
            recover_batches(connection)

    def create_project(self, name: str, mode: str) -> dict[str, Any]:
        project = {
            "id": uuid.uuid4().hex,
            "name": name.strip(),
            "mode": mode,
            "status": "draft",
            "created_at": utc_now(),
        }
        with self.connection() as connection:
            connection.execute(
                "INSERT INTO projects (id, name, mode, status, created_at) VALUES (?, ?, ?, ?, ?)",
                tuple(project.values()),
            )
        return project

    def get_project(self, project_id: str) -> dict[str, Any] | None:
        with self.connection() as connection:
            row = connection.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        return dict(row) if row else None

    def list_projects(
        self,
        *,
        page: int = 1,
        page_size: int = 20,
        status: str | None = None,
    ) -> tuple[list[dict[str, Any]], int]:
        offset = (page - 1) * page_size
        with self.connection() as connection:
            if status:
                total = connection.execute(
                    "SELECT COUNT(*) FROM projects WHERE status = ?",
                    (status,),
                ).fetchone()[0]
                rows = connection.execute(
                    "SELECT * FROM projects WHERE status = ? ORDER BY created_at DESC LIMIT ? OFFSET ?",
                    (status, page_size, offset),
                ).fetchall()
            else:
                total = connection.execute("SELECT COUNT(*) FROM projects").fetchone()[0]
                rows = connection.execute(
                    "SELECT * FROM projects ORDER BY created_at DESC LIMIT ? OFFSET ?",
                    (page_size, offset),
                ).fetchall()
        return [dict(row) for row in rows], int(total)

    def list_references(self, limit_projects: int) -> list[dict[str, Any]]:
        # Limit projects before joining, matching the vault's recent-project view.
        with self.connection() as connection:
            rows = connection.execute(
                """SELECT a.id AS artifact_id, a.project_id, p.name AS project_name, a.filename,
                          a.sha256, a.duration_ms, a.sample_rate, a.size_bytes, a.created_at
                   FROM (SELECT id, name FROM projects ORDER BY created_at DESC, rowid DESC LIMIT ?) AS p
                   JOIN artifacts AS a ON a.project_id=p.id AND a.kind='reference'
                   ORDER BY a.created_at DESC, a.rowid DESC""",
                (limit_projects,),
            )
            unique = {}
            for row in rows:
                key = row["sha256"] or (row["filename"], row["size_bytes"] or 0)
                if key not in unique:
                    unique[key] = dict(row)
            return list(unique.values())

    def delete_project(self, project_id: str, *, before_commit: Callable[[], None] | None = None) -> bool:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            if connection.execute(
                "SELECT 1 FROM jobs WHERE project_id=? AND status IN ('queued','running') LIMIT 1", (project_id,)
            ).fetchone():
                raise ValueError("项目仍有任务在执行，请等待完成或取消任务")
            cursor = connection.execute("DELETE FROM projects WHERE id = ?", (project_id,))
            if cursor.rowcount and before_commit:
                before_commit()
        return cursor.rowcount > 0

    @staticmethod
    def _source_id(connection: sqlite3.Connection, project_id: str) -> str | None:
        row = connection.execute(
            "SELECT id FROM artifacts WHERE project_id=? AND kind='source' ORDER BY rowid DESC LIMIT 1",
            (project_id,),
        ).fetchone()
        return row[0] if row else None

    def create_artifact(self, project_id: str, values: dict[str, Any]) -> dict[str, Any]:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            self._require_project(connection, project_id)
            if values["kind"] == "source":
                connection.execute("UPDATE projects SET status='draft' WHERE id=?", (project_id,))
            return self._insert_artifact(connection, project_id, values, self._source_id(connection, project_id))

    @staticmethod
    def _insert_artifact(
        connection: sqlite3.Connection, project_id: str, values: dict[str, Any], source_id: str | None
    ) -> dict[str, Any]:
        artifact_id = uuid.uuid4().hex
        if values["kind"] in {"source", "vocals", "converted_vocal"}:
            connection.execute("DELETE FROM active_song_versions WHERE project_id=?", (project_id,))
        if values["kind"] == "source":
            source_id = artifact_id
        elif values["kind"] in {"reference", "tts", "model"}:
            source_id = None
        artifact = {
            "id": artifact_id,
            "project_id": project_id,
            "kind": values["kind"],
            "filename": values["filename"],
            "media_type": values["media_type"],
            "storage_key": values["storage_key"],
            "duration_ms": values.get("duration_ms"),
            "sample_rate": values.get("sample_rate"),
            "channels": values.get("channels"),
            "size_bytes": values.get("size_bytes"),
            "sha256": values.get("sha256"),
            "created_at": utc_now(),
            "source_artifact_id": source_id,
        }
        connection.execute(
            """INSERT INTO artifacts (
                id, project_id, kind, filename, media_type, storage_key,
                duration_ms, sample_rate, channels, size_bytes, sha256, created_at, source_artifact_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            tuple(artifact.values()),
        )
        return artifact

    def get_artifact(self, artifact_id: str) -> dict[str, Any] | None:
        with self.connection() as connection:
            row = connection.execute("SELECT * FROM artifacts WHERE id = ?", (artifact_id,)).fetchone()
        return dict(row) if row else None

    def get_project_artifact(self, project_id: str, artifact_id: str) -> dict[str, Any] | None:
        with self.connection() as connection:
            row = connection.execute(
                """SELECT * FROM artifacts WHERE project_id = ? AND id = ?
                   AND (kind IN ('reference','tts','model') OR source_artifact_id IS
                        (SELECT id FROM artifacts WHERE project_id=? AND kind='source' ORDER BY rowid DESC LIMIT 1))""",
                (project_id, artifact_id, project_id),
            ).fetchone()
        return dict(row) if row else None

    def get_source_artifact(self, project_id: str) -> dict[str, Any] | None:
        with self.connection() as connection:
            row = connection.execute(
                "SELECT * FROM artifacts WHERE project_id = ? AND kind = 'source' ORDER BY rowid DESC LIMIT 1",
                (project_id,),
            ).fetchone()
        return dict(row) if row else None

    def list_artifacts(self, project_id: str, *, include_history: bool = False) -> list[dict[str, Any]]:
        with self.connection() as connection:
            connection.execute("BEGIN")
            source_id = self._source_id(connection, project_id)
            selection = None if include_history else connection.execute(
                """SELECT v.vocal_artifact_id, a.track_changed_at FROM active_song_versions a
                   JOIN song_versions v ON v.id=a.version_id WHERE a.project_id=?""",
                (project_id,),
            ).fetchone()
            # Use the settings of the rendered voice, including pre-existing RVC jobs.
            conversions = {}
            for job in connection.execute(
                """SELECT metrics_json FROM jobs WHERE project_id=? AND job_type='voice_conversion'
                   AND status='completed' AND engine IN ('rvc', 'seedvc')
                   AND (? OR source_artifact_id IS NULL OR source_artifact_id=?)""",
                (project_id, include_history, source_id),
            ):
                metrics = json.loads(job[0] or "{}")
                if artifact_id := metrics.pop("converted_vocal_artifact_id", None):
                    conversions[artifact_id] = metrics
            for edit in connection.execute(
                """SELECT vocal_artifact_id, conversion_json FROM song_versions
                   WHERE project_id=? AND edit_job_id IS NOT NULL AND (? OR source_artifact_id=?)""",
                (project_id, include_history, source_id),
            ):
                conversions[edit["vocal_artifact_id"]] = json.loads(edit["conversion_json"])
            rows = connection.execute(
                """SELECT * FROM artifacts WHERE project_id = ? AND
                   (? OR kind IN ('reference','tts','model') OR source_artifact_id IS ?)
                   ORDER BY rowid""",
                (project_id, include_history, source_id),
            ).fetchall()
        # Re-separating the same source supersedes earlier conversions and mixes.
        hidden: set[str] = set()
        current = []
        for row in reversed(rows):
            if not include_history and row["kind"] in hidden:
                continue
            if selection:
                if row["kind"] == "converted_vocal" and row["id"] != selection["vocal_artifact_id"]:
                    continue
                if row["kind"] == "mix" and row["created_at"] < (selection["track_changed_at"] or ""):
                    continue
            item = dict(row)
            if item["id"] in conversions:
                item["conversion"] = conversions[item["id"]]
            current.append(item)
            if row["kind"] == "vocals":
                hidden.update(("converted_vocal", "preview", "mix"))
            elif row["kind"] == "converted_vocal":
                hidden.add("mix")
        return current[::-1]

    @staticmethod
    def _require_project(connection: sqlite3.Connection, project_id: str) -> None:
        if not connection.execute("SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone():
            raise LookupError("项目已删除")

    def create_job(
        self, project_id: str, job_type: str, engine: str | None, *, expected_source_id: str | None = None,
        connection: sqlite3.Connection | None = None,
    ) -> dict[str, Any]:
        job = {
            "id": uuid.uuid4().hex,
            "project_id": project_id,
            "type": job_type,
            "status": "queued",
            "stage": "validating",
            "engine": engine,
            "progress": 0,
            "message": "任务已排队",
            "error_code": None,
            "error_message": None,
            "metrics": None,
            "created_at": utc_now(),
            "started_at": None,
            "finished_at": None,
        }
        transaction = self.connection() if connection is None else nullcontext(connection)
        with transaction as connection:
            if not connection.in_transaction:
                connection.execute("BEGIN IMMEDIATE")
            self._require_project(connection, project_id)
            source_id = self._source_id(connection, project_id)
            if expected_source_id is not None and source_id != expected_source_id:
                raise ValueError("原唱已替换，请刷新后重试")
            connection.execute(
                """
                INSERT INTO jobs (
                    id, project_id, job_type, status, stage, engine, progress,
                    message, error_code, error_message, metrics_json,
                    created_at, started_at, finished_at, source_artifact_id, owner_pid
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    job["id"],
                    job["project_id"],
                    job["type"],
                    job["status"],
                    job["stage"],
                    job["engine"],
                    job["progress"],
                    job["message"],
                    job["error_code"],
                    job["error_message"],
                    None,
                    job["created_at"],
                    job["started_at"],
                    job["finished_at"],
                    source_id,
                    os.getpid(),
                ),
            )
        return job

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self.connection() as connection:
            row = connection.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return self._job(row) if row else None

    def list_jobs(self, project_id: str, job_type: str | None, limit: int) -> list[dict[str, Any]]:
        with self.connection() as connection:
            rows = connection.execute(
                """SELECT * FROM jobs WHERE project_id=? AND (? IS NULL OR job_type=?)
                   ORDER BY rowid DESC LIMIT ?""", (project_id, job_type, job_type, limit),
            ).fetchall()
        return [self._job(row) for row in rows]

    @staticmethod
    def _job(row: sqlite3.Row) -> dict[str, Any]:
        job = dict(row)
        job["type"] = job.pop("job_type")
        job["metrics"] = json.loads(job.pop("metrics_json") or "null")
        job.pop("owner_pid")
        return job

    def _inputs_changed(self, connection: sqlite3.Connection, job: sqlite3.Row) -> bool:
        if job["job_type"] == "tts":
            return False
        if job["source_artifact_id"] != self._source_id(connection, job["project_id"]):
            return True
        if job["job_type"] not in {"voice_conversion", "mixing"}:
            return False
        # An edit preview or a CPU mix may finish after the active vocal changed.
        needs_active_track = job["job_type"] == "mixing" or job["engine"] == "edit-preview"
        if needs_active_track and connection.execute(
            "SELECT 1 FROM active_song_versions WHERE project_id=? AND track_changed_at>?",
            (job["project_id"], job["created_at"]),
        ).fetchone():
            return True
        return connection.execute(
            """SELECT 1 FROM artifacts WHERE project_id=? AND created_at>?
               AND (kind='vocals' OR (kind='converted_vocal' AND ?)) LIMIT 1""",
            (job["project_id"], job["created_at"], needs_active_track),
        ).fetchone() is not None

    def complete_job(
        self, job_id: str, outputs: dict[str, dict[str, Any]], message: str,
        *, project_status: str | None = None, metrics: dict[str, Any] | None = None,
        metrics_builder: Callable[[dict[str, str]], dict[str, Any]] | None = None,
        validate: Callable[[sqlite3.Connection], None] | None = None,
    ) -> None:
        # Keep file hashing and inference outside this short write transaction.
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            job = connection.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
            if not job or job["status"] != "running":
                return
            project_id = job["project_id"]
            try:
                if self._inputs_changed(connection, job):
                    raise ValueError("输入音轨已更新，请重新执行任务")
                if validate:
                    validate(connection)
            except ValueError as exc:
                connection.execute(
                    "UPDATE jobs SET status='cancelled', message=?, finished_at=? WHERE id=?",
                    (str(exc), utc_now(), job_id),
                )
                return
            artifact_ids = {}
            for key, values in outputs.items():
                artifact = self._insert_artifact(connection, project_id, values, job["source_artifact_id"])
                artifact_ids[key] = artifact["id"]
            result = metrics_builder(artifact_ids) if metrics_builder else {**(metrics or {}), **artifact_ids}
            if project_status:
                connection.execute("UPDATE projects SET status=? WHERE id=?", (project_status, project_id))
            connection.execute(
                """UPDATE jobs SET status='completed', progress=100, message=?, metrics_json=?, finished_at=?
                   WHERE id=?""", (message, json.dumps(result, ensure_ascii=False), utc_now(), job_id)
            )

    def update_job(self, job_id: str, **updates: Any) -> None:
        allowed = {
            "status",
            "stage",
            "progress",
            "message",
            "error_code",
            "error_message",
            "started_at",
            "finished_at",
        }
        fields: list[str] = []
        values: list[Any] = []
        for key, value in updates.items():
            if key == "metrics":
                fields.append("metrics_json = ?")
                values.append(json.dumps(value, ensure_ascii=False))
                continue
            if key not in allowed:
                raise ValueError(f"Unsupported job field: {key}")
            fields.append(f"{key} = ?")
            values.append(value)
        if not fields:
            return
        values.append(job_id)
        with self.connection() as connection:
            connection.execute(
                f"UPDATE jobs SET {', '.join(fields)} WHERE id = ? AND status IN ('queued','running')", values
            )

    def preview_cleanup_snapshot(self) -> tuple[list[sqlite3.Row], set[str], set[str]]:
        # Never hold a SQLite write transaction during a potentially slow directory walk.
        with self.connection() as connection:
            connection.execute("BEGIN")
            previews = connection.execute("SELECT id, storage_key FROM artifacts WHERE kind='preview'").fetchall()
            finished = {row[0] for row in connection.execute(
                "SELECT id FROM jobs WHERE engine LIKE '%-preview' AND status IN ('completed','cancelled','failed')"
            )}
            busy_projects = {row[0] for row in connection.execute(
                "SELECT DISTINCT project_id FROM jobs WHERE status IN ('running','queued')"
            )}
        return previews, finished, busy_projects

    def remove_preview_records(self, artifact_ids: list[str]) -> None:
        with self.connection() as connection:
            connection.executemany(
                "DELETE FROM artifacts WHERE id=? AND kind='preview'", [(item,) for item in artifact_ids]
            )
