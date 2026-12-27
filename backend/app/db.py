from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator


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
        with self.connection() as connection:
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

                CREATE INDEX IF NOT EXISTS idx_artifacts_project_id ON artifacts(project_id);
                CREATE INDEX IF NOT EXISTS idx_jobs_project_id ON jobs(project_id);
                """
            )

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

    def delete_project(self, project_id: str) -> bool:
        with self.connection() as connection:
            cursor = connection.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        return cursor.rowcount > 0

    def update_project_status(self, project_id: str, status: str) -> None:
        with self.connection() as connection:
            connection.execute("UPDATE projects SET status = ? WHERE id = ?", (status, project_id))

    def create_artifact(self, project_id: str, values: dict[str, Any]) -> dict[str, Any]:
        artifact = {
            "id": uuid.uuid4().hex,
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
        }
        with self.connection() as connection:
            connection.execute(
                """
                INSERT INTO artifacts (
                    id, project_id, kind, filename, media_type, storage_key,
                    duration_ms, sample_rate, channels, size_bytes, sha256, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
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
                "SELECT * FROM artifacts WHERE project_id = ? AND id = ?",
                (project_id, artifact_id),
            ).fetchone()
        return dict(row) if row else None

    def get_source_artifact(self, project_id: str) -> dict[str, Any] | None:
        with self.connection() as connection:
            row = connection.execute(
                "SELECT * FROM artifacts WHERE project_id = ? AND kind = 'source' ORDER BY created_at DESC LIMIT 1",
                (project_id,),
            ).fetchone()
        return dict(row) if row else None

    def list_artifacts(self, project_id: str) -> list[dict[str, Any]]:
        with self.connection() as connection:
            rows = connection.execute(
                "SELECT * FROM artifacts WHERE project_id = ? ORDER BY created_at ASC",
                (project_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def create_job(self, project_id: str, job_type: str, engine: str | None) -> dict[str, Any]:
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
        with self.connection() as connection:
            connection.execute(
                """
                INSERT INTO jobs (
                    id, project_id, job_type, status, stage, engine, progress,
                    message, error_code, error_message, metrics_json,
                    created_at, started_at, finished_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                ),
            )
        return job

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self.connection() as connection:
            row = connection.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not row:
            return None
        job = dict(row)
        job["type"] = job.pop("job_type")
        job["metrics"] = json.loads(job.pop("metrics_json")) if job.get("metrics_json") else None
        return job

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
            connection.execute(f"UPDATE jobs SET {', '.join(fields)} WHERE id = ?", values)
