from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi import BackgroundTasks, HTTPException
from pydantic import BaseModel

from ..core.database import Database
from ..dependencies import Resources


MISSING_RESOURCE = {404: {"description": "Project, artifact or model not found"}}
STALE_INPUT = {409: {"description": "Project state or input revision changed"}}


def ensure_project(database: Database, project_id: str) -> dict:
    project = database.get_project(project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def with_download_url(artifact: dict) -> dict:
    return {
        **artifact,
        "download_url": artifact.get("download_url") or f"/api/v1/artifacts/{artifact['id']}/download",
    }


def queue_job(
    resources: Resources,
    background_tasks: BackgroundTasks,
    project_id: str,
    job_type: str,
    engine_name: str,
    handler: Callable[..., None],
    engine: Any,
    payload: BaseModel,
    input_artifact: dict,
    **options: Any,
) -> dict:
    try:
        job = resources.database.create_job(
            project_id, job_type, engine_name, expected_source_id=input_artifact["source_artifact_id"]
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    background_tasks.add_task(
        resources.scheduler.run, handler, resources.database, resources.storage,
        engine, job, payload.model_dump(), **options,
    )
    return job
