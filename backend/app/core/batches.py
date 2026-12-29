from __future__ import annotations

import json
import os
import sqlite3
import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING

from .processes import is_process_alive

if TYPE_CHECKING:
    from .database import Database
    from .storage import Storage


@dataclass(frozen=True)
class BatchStep:
    job_id: str
    payload: dict


def initialize_batches(connection: sqlite3.Connection) -> None:
    # Keep the current job and its inputs together. A batch has no independent
    # state to synchronize: its status is derived from the ordered items.
    connection.execute(
        """CREATE TABLE IF NOT EXISTS batch_items (
            id TEXT PRIMARY KEY,
            batch_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            source_artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
            settings_json TEXT NOT NULL,
            job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE CASCADE,
            stage TEXT NOT NULL,
            status TEXT NOT NULL,
            error_message TEXT,
            outputs_json TEXT NOT NULL DEFAULT '{}',
            output_artifact_id TEXT
        )"""
    )
    connection.execute("CREATE INDEX IF NOT EXISTS idx_batch_items_batch ON batch_items(batch_id)")
    connection.execute(
        """CREATE UNIQUE INDEX IF NOT EXISTS idx_batch_items_active ON batch_items(project_id)
           WHERE status = 'active'"""
    )


_ITEM_QUERY = """
    SELECT b.*, j.status AS job_status, j.owner_pid, j.progress, j.metrics_json,
           j.error_message AS job_error, j.message, s.filename, a.storage_key AS output_path
    FROM batch_items b JOIN jobs j ON b.job_id = j.id
    JOIN artifacts s ON s.id = b.source_artifact_id
    LEFT JOIN artifacts a ON a.id = b.output_artifact_id
"""


def _stages(settings: dict) -> list[str]:
    stages = ["separation"]
    if settings.get("conversion") is not None:
        stages.append("conversion")
    if settings.get("mix") is not None:
        stages.append("mixing")
    return stages


def _item_response(row: sqlite3.Row) -> dict:
    item = {key: row[key] for key in (
        "id", "project_id", "source_artifact_id", "filename", "status", "stage",
        "job_id", "error_message", "output_artifact_id", "output_path",
    )}
    stages = _stages(json.loads(row["settings_json"]))
    if row["status"] == "active":
        waiting = row["stage"] == "separation" and row["job_status"] == "queued"
        item["status"] = "queued" if waiting else "running"
        if row["job_status"] == "cancelled":
            item["status"] = "cancelled"
            item["error_message"] = row["message"]
    item["progress"] = (100 * stages.index(row["stage"]) + row["progress"]) // len(stages)
    return item


def _batch_status(items: list[dict]) -> str:
    states = {item["status"] for item in items}
    if states == {"queued"}:
        return "queued"
    if states.intersection({"running", "queued"}):
        return "running"
    if "failed" in states:
        return "failed"
    if "cancelled" in states:
        return "cancelled"
    return "completed"


def list_batches(database: Database, batch_id: str | None = None) -> list[dict]:
    if batch_id is not None:
        where = "WHERE b.batch_id=?"
        params = (batch_id,)
    else:
        where = """WHERE b.batch_id IN (
            SELECT batch_id FROM batch_items GROUP BY batch_id ORDER BY MAX(rowid) DESC LIMIT 50
        )"""
        params = ()
    with database.connection() as connection:
        rows = connection.execute(_ITEM_QUERY + where + " ORDER BY b.created_at DESC, b.rowid", params).fetchall()
    batches = {}
    for row in rows:
        key = row["batch_id"]
        batch = batches.setdefault(key, {"id": key, "created_at": row["created_at"], "items": []})
        batch["items"].append(_item_response(row))
    for batch in batches.values():
        batch["status"] = _batch_status(batch["items"])
    return list(batches.values())


def _check_available(connection: sqlite3.Connection, project_id: str) -> None:
    if connection.execute(
        "SELECT 1 FROM batch_items WHERE project_id=? AND status='active'", (project_id,)
    ).fetchone():
        raise ValueError("该项目已有批量任务正在执行")


def create_batch(database: Database, items: list[dict], created_at: str) -> tuple[str, list[BatchStep]]:
    batch_id = uuid.uuid4().hex
    steps = []
    with database.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        for item in items:
            project_id = item["project_id"]
            _check_available(connection, project_id)
            job = database.create_job(
                project_id, "separation", "audio-separator",
                expected_source_id=item["source_artifact_id"], connection=connection,
            )
            connection.execute(
                """INSERT INTO batch_items (
                    id, batch_id, created_at, project_id, source_artifact_id,
                    settings_json, job_id, stage, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'separation', 'active')""",
                (uuid.uuid4().hex, batch_id, created_at, project_id, item["source_artifact_id"],
                 json.dumps(item, ensure_ascii=False), job["id"]),
            )
            steps.append(BatchStep(job["id"], item["separation"]))
    return batch_id, steps


def _schedule_stage(
    database: Database, connection: sqlite3.Connection, row: sqlite3.Row,
    stage: str, outputs: dict, settings: dict,
) -> BatchStep:
    # Validate under the same write lock as job creation. Another request can
    # replace a stem or restore a different version between two batch stages.
    if stage != "separation":
        from .versions import require_selection

        selected = require_selection(connection, row["project_id"])
        if selected.stem_id != outputs["vocals"]:
            raise ValueError("分离人声已更新，请重新创建批次")
        if stage == "mixing" and selected.vocal_id != outputs.get("converted_vocal", outputs["vocals"]):
            raise ValueError("当前人声音轨已切换，请重新创建批次")

    if stage == "separation":
        kind, engine = "separation", "audio-separator"
        payload = settings["separation"]
    elif stage == "conversion":
        kind, engine = "voice_conversion", settings["conversion"]["engine"]
        payload = {**settings["conversion"], "vocal_artifact_id": outputs["vocals"]}
    else:
        kind, engine = "mixing", "audio-mixer"
        payload = {
            **settings["mix"],
            "vocal_artifact_id": outputs.get("converted_vocal", outputs["vocals"]),
            "original_vocal_artifact_id": outputs["vocals"],
            "instrumental_artifact_id": outputs["instrumental"],
        }
    job = database.create_job(
        row["project_id"], kind, engine, expected_source_id=row["source_artifact_id"], connection=connection,
    )
    connection.execute(
        """UPDATE batch_items SET job_id=?, stage=?, status='active', error_message=NULL,
           outputs_json=? WHERE id=?""",
        (job["id"], stage, json.dumps(outputs), row["id"]),
    )
    return BatchStep(job["id"], payload)


def _finish(
    connection: sqlite3.Connection, row: sqlite3.Row, status: str,
    error: str | None = None, output_id: str | None = None,
) -> None:
    connection.execute(
        "UPDATE batch_items SET status=?, error_message=?, output_artifact_id=? WHERE id=?",
        (status, error, output_id, row["id"]),
    )


def _settle(
    connection: sqlite3.Connection, row: sqlite3.Row, *, database: Database | None = None, cancel: bool = False,
) -> BatchStep | None:
    """Consume a finished job once, even if cancel or restart wins the race to advance it."""
    if row["job_status"] in {"failed", "cancelled"}:
        _finish(connection, row, row["job_status"], row["job_error"] or row["message"])
        return None
    if row["job_status"] != "completed":
        _finish(connection, row, "cancelled" if cancel else "failed", "任务已取消" if cancel else "批量任务已中断")
        return None

    settings = json.loads(row["settings_json"])
    stages = _stages(settings)
    metrics = json.loads(row["metrics_json"])
    outputs = json.loads(row["outputs_json"])
    kind = {"separation": "vocals", "conversion": "converted_vocal", "mixing": "mix"}[row["stage"]]
    outputs[kind] = metrics[f"{kind}_artifact_id"]
    if row["stage"] == "separation":
        outputs["instrumental"] = metrics["instrumental_artifact_id"]
    if row["stage"] == stages[-1]:
        _finish(connection, row, "completed", output_id=outputs[kind])
    elif cancel:
        _finish(connection, row, "cancelled", "任务已取消")
    elif database is None:
        connection.execute("UPDATE batch_items SET outputs_json=? WHERE id=?", (json.dumps(outputs), row["id"]))
        _finish(connection, row, "failed", "任务因服务退出而中断，请重试")
    else:
        next_stage = stages[stages.index(row["stage"]) + 1]
        try:
            return _schedule_stage(database, connection, row, next_stage, outputs, settings)
        except (LookupError, ValueError) as exc:
            _finish(connection, row, "failed", str(exc))
    return None


def advance_item(database: Database, job_id: str) -> BatchStep | None:
    with database.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = connection.execute(
            _ITEM_QUERY + "WHERE b.job_id=? AND b.status='active'", (job_id,)
        ).fetchone()
        if row:
            return _settle(connection, row, database=database)
    return None


def recover_batches(connection: sqlite3.Connection) -> None:
    rows = connection.execute(_ITEM_QUERY + "WHERE b.status='active'").fetchall()
    for row in rows:
        owner = row["owner_pid"]
        if owner and owner != os.getpid() and is_process_alive(owner):
            continue
        _settle(connection, row)


def cancel_items(database: Database, batch_id: str, item_id: str | None, finished_at: str) -> list[str]:
    cancelled = []
    with database.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        rows = connection.execute(
            _ITEM_QUERY + "WHERE b.batch_id=? AND (? IS NULL OR b.id=?)", (batch_id, item_id, item_id)
        ).fetchall()
        if not rows:
            raise LookupError("批次或批次项不存在")
        for row in rows:
            if row["status"] != "active":
                continue
            if row["job_status"] in {"queued", "running"}:
                connection.execute(
                    "UPDATE jobs SET status='cancelled', message='任务已取消', finished_at=? WHERE id=?",
                    (finished_at, row["job_id"]),
                )
                cancelled.append(row["job_id"])
            _settle(connection, row, cancel=True)
    return cancelled


def _output_available(storage: Storage, artifact: sqlite3.Row | None) -> bool:
    if artifact is None:
        return False
    path = storage.path_for_key(artifact["storage_key"])
    try:
        return path.is_file() and (artifact["size_bytes"] is None or path.stat().st_size == artifact["size_bytes"])
    except OSError:
        return False


def retry_item(database: Database, storage: Storage, batch_id: str, item_id: str) -> BatchStep:
    with database.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = connection.execute(
            "SELECT * FROM batch_items WHERE batch_id=? AND id=?", (batch_id, item_id)
        ).fetchone()
        if not row:
            raise LookupError("批次项不存在")
        if row["status"] != "failed":
            raise ValueError("只能重试失败的批次项")
        _check_available(connection, row["project_id"])
        settings = json.loads(row["settings_json"])
        outputs = json.loads(row["outputs_json"])
        for kind, artifact_id in list(outputs.items()):
            artifact = connection.execute(
                """SELECT id, storage_key, size_bytes FROM artifacts WHERE project_id=? AND source_artifact_id=?
                   AND kind=? ORDER BY rowid DESC LIMIT 1""",
                (row["project_id"], row["source_artifact_id"], kind),
            ).fetchone()
            if artifact and artifact["id"] != artifact_id:
                raise ValueError("项目音轨已更新，请重新创建批次")
            if not _output_available(storage, artifact):
                del outputs[kind]
        if "vocals" not in outputs or "instrumental" not in outputs:
            stage = "separation"
            outputs.clear()
        elif settings.get("conversion") is not None and "converted_vocal" not in outputs:
            stage = "conversion"
        else:
            stage = "mixing"
        return _schedule_stage(database, connection, row, stage, outputs, settings)
