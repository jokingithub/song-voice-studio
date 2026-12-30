from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException, Query

from ..core.database import utc_now
from ..dependencies import ResourcesDep
from ..schemas.job import JobResponse, JobType, ProjectJobs
from .common import MISSING_RESOURCE, ensure_project

router = APIRouter()


@router.get("/projects/{project_id}/jobs", response_model=ProjectJobs, responses=MISSING_RESOURCE)
def project_jobs(
    resources: ResourcesDep, project_id: str, job_type: JobType | None = Query(None, alias="type"),
    limit: int = Query(20, ge=1, le=100),
) -> dict:
    ensure_project(resources.database, project_id)
    return {"items": resources.database.list_jobs(project_id, job_type, limit)}


@router.get("/jobs/{job_id}", response_model=JobResponse)
def get_job(resources: ResourcesDep, job_id: str) -> dict:
    job = resources.database.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


@router.post("/jobs/{job_id}/cancel", response_model=JobResponse, status_code=202)
async def cancel_job(resources: ResourcesDep, job_id: str) -> dict:
    await asyncio.to_thread(
        resources.database.update_job, job_id, status="cancelled", message="任务已取消", finished_at=utc_now(),
    )
    resources.scheduler.cancel(job_id)
    return await asyncio.to_thread(get_job, resources, job_id)
