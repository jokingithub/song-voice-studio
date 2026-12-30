from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from fastapi import APIRouter, HTTPException, Response

from ..core import versions
from ..dependencies import ResourcesDep
from ..schemas.versions import (
    ApplyEditRequest,
    Preset,
    PresetInput,
    PresetList,
    SongVersion,
    SongVersionInput,
    SongVersionList,
)
from ..services.version_service import apply_edit

router = APIRouter()


@contextmanager
def _version_errors() -> Iterator[None]:
    try:
        yield
    except versions.VersionConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/presets", response_model=PresetList)
def list_presets(resources: ResourcesDep) -> dict:
    return {"items": versions.list_presets(resources.database)}


@router.post("/presets", response_model=Preset, status_code=201)
def create_preset(resources: ResourcesDep, payload: PresetInput) -> dict:
    return versions.create_preset(resources.database, **payload.model_dump())


@router.delete("/presets/{preset_id}", status_code=204)
def delete_preset(resources: ResourcesDep, preset_id: str) -> Response:
    if not versions.delete_preset(resources.database, preset_id):
        raise HTTPException(status_code=404, detail="预设不存在")
    return Response(status_code=204)


@router.get("/projects/{project_id}/versions", response_model=SongVersionList)
def list_song_versions(resources: ResourcesDep, project_id: str) -> dict:
    with _version_errors():
        return versions.list_versions(resources.database, project_id)


@router.post("/projects/{project_id}/versions", response_model=SongVersion, status_code=201)
def save_song_version(resources: ResourcesDep, project_id: str, payload: SongVersionInput) -> dict:
    with _version_errors():
        return versions.save_version(resources.database, project_id, **payload.model_dump())


@router.post("/projects/{project_id}/versions/{version_id}/restore", response_model=SongVersion)
def restore_song_version(resources: ResourcesDep, project_id: str, version_id: str) -> dict:
    with _version_errors():
        return versions.restore_version(resources.database, project_id, version_id)


@router.post("/projects/{project_id}/edits/{job_id}/apply", response_model=SongVersion, status_code=201)
def apply_local_edit(resources: ResourcesDep, project_id: str, job_id: str, payload: ApplyEditRequest) -> dict:
    with _version_errors():
        return apply_edit(resources.database, resources.storage, project_id, job_id, payload)
