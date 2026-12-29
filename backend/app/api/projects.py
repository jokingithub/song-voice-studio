from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.responses import Response

from ..dependencies import Resources, ResourcesDep
from ..schemas import ArtifactResponse, ProjectCreate, ProjectResponse
from ..services.project_service import save_audio
from .common import ensure_project, with_download_url

router = APIRouter()


@router.get("/references")
def list_references(resources: ResourcesDep, limit_projects: int = Query(default=25, ge=1, le=100)) -> dict:
    items = resources.database.list_references(limit_projects)
    for item in items:
        item["download_url"] = f"/api/v1/artifacts/{item['artifact_id']}/download"
    return {"items": items}


@router.post("/projects", response_model=ProjectResponse, status_code=201)
def create_project(resources: ResourcesDep, payload: ProjectCreate) -> dict:
    return resources.database.create_project(payload.name, payload.mode)


@router.get("/projects")
def list_projects(
    resources: ResourcesDep,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    status: str | None = None,
) -> dict:
    items, total = resources.database.list_projects(page=page, page_size=page_size, status=status)
    return {"items": items, "page": page, "page_size": page_size, "total": total}


@router.get("/projects/{project_id}", response_model=ProjectResponse)
def get_project(resources: ResourcesDep, project_id: str) -> dict:
    return ensure_project(resources.database, project_id)


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(resources: ResourcesDep, project_id: str) -> Response:
    if project_id in resources.scheduler.active_jobs().values():
        raise HTTPException(status_code=409, detail="任务仍在释放文件，请稍后重试")
    try:
        with resources.storage.stage_project_deletion(project_id) as stage:
            if not resources.database.delete_project(project_id, before_commit=stage):
                raise HTTPException(status_code=404, detail="Project not found")
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=409, detail="无法移动项目目录，请关闭正在使用项目文件的程序后重试") from exc
    return Response(status_code=204)


async def _upload_audio(resources: Resources, project_id: str, file: UploadFile, kind: str) -> dict:
    await asyncio.to_thread(ensure_project, resources.database, project_id)
    try:
        artifact = await save_audio(resources.database, resources.storage, project_id, file, kind)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return with_download_url(artifact)


@router.post("/projects/{project_id}/source", response_model=ArtifactResponse, status_code=201)
async def upload_source(resources: ResourcesDep, project_id: str, file: Annotated[UploadFile, File(...)]) -> dict:
    return await _upload_audio(resources, project_id, file, "source")


@router.post("/projects/{project_id}/reference", response_model=ArtifactResponse, status_code=201)
async def upload_reference(resources: ResourcesDep, project_id: str, file: Annotated[UploadFile, File(...)]) -> dict:
    return await _upload_audio(resources, project_id, file, "reference")
