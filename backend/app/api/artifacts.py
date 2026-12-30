from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse

from ..audio.mixer import AudioMixerUnavailable
from ..dependencies import ResourcesDep
from ..services.mixing_service import instrumental_for_mix
from .common import ensure_project, with_download_url

router = APIRouter()


@router.get("/projects/{project_id}/artifacts")
def list_project_artifacts(resources: ResourcesDep, project_id: str, include_history: bool = False) -> dict:
    ensure_project(resources.database, project_id)
    items = resources.database.list_artifacts(project_id, include_history=include_history)
    return {"items": [with_download_url(item) for item in items]}


@router.get("/artifacts/{artifact_id}/download")
def download_artifact(
    resources: ResourcesDep,
    artifact_id: str,
    pitch_shift: Annotated[int, Query(ge=-24, le=24)] = 0,
) -> FileResponse:
    artifact = resources.database.get_artifact(artifact_id)
    if not artifact:
        raise HTTPException(status_code=404, detail="Artifact not found")
    path = resources.storage.path_for_key(artifact["storage_key"])
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Artifact file not found")
    if pitch_shift:
        if artifact["kind"] != "instrumental":
            raise HTTPException(status_code=400, detail="伴奏移调只适用于分离后的伴奏")
        try:
            path = instrumental_for_mix(resources.storage, artifact, pitch_shift)
        except AudioMixerUnavailable as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return FileResponse(path, media_type="audio/wav", filename=path.name)
    return FileResponse(path, media_type=artifact["media_type"], filename=artifact["filename"])
