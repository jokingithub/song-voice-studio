from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from ..dependencies import Resources, ResourcesDep
from ..model_management.catalog import BaseModelFiles
from ..model_management.importer import import_model, store_base_file

router = APIRouter()


@router.get("/models")
def list_models(resources: ResourcesDep, engine: str | None = None, status: str | None = None) -> dict:
    return {"items": resources.models.installed(engine, status)}


@router.get("/models/catalog")
def list_model_catalog(resources: ResourcesDep, engine: str | None = None, status: str | None = None) -> dict:
    """Return installed and downloadable model definitions for the model manager."""
    return {"items": resources.models.with_downloads(resources.downloads.list(), engine, status)}


@router.post("/models/{model_id}/download", status_code=202)
def start_model_download(resources: ResourcesDep, model_id: str) -> dict:
    catalog_item = resources.models.find(model_id)
    if not catalog_item:
        raise HTTPException(status_code=404, detail="模型不存在")
    if not catalog_item.get("downloadable"):
        raise HTTPException(status_code=409, detail="该模型没有配置可用的下载源")
    if catalog_item.get("status") == "ready":
        return {
            "id": f"already-installed-{model_id}",
            "model_id": model_id,
            "status": "completed",
            "progress": 100.0,
            "message": "模型已经安装",
            "error": None,
            "started_at": None,
            "finished_at": None,
        }
    return resources.downloads.start(model_id, catalog_item["engine"])


@router.get("/models/downloads/{job_id}")
def get_model_download(resources: ResourcesDep, job_id: str) -> dict:
    job = resources.downloads.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="模型下载任务不存在")
    return job


@router.post("/models/downloads/{job_id}/cancel")
def cancel_model_download(resources: ResourcesDep, job_id: str) -> dict:
    job = resources.downloads.cancel(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="模型下载任务不存在")
    return job


@router.post("/models/{model_id}/download/cancel")
def cancel_model_download_by_model(resources: ResourcesDep, model_id: str) -> dict:
    job = resources.downloads.cancel_by_model(model_id)
    if not job:
        return {
            "id": f"idle-{model_id}",
            "model_id": model_id,
            "status": "cancelled",
            "progress": 0.0,
            "message": "当前没有进行中的下载任务",
            "error": None,
            "started_at": None,
            "finished_at": None,
        }
    return job


@router.get("/rvc/runtime")
def get_rvc_runtime_status(resources: ResourcesDep) -> dict:
    return resources.rvc_runtime.get_status()


@router.post("/rvc/runtime/install", status_code=202)
def install_rvc_runtime(resources: ResourcesDep) -> dict:
    return resources.rvc_runtime.start()


@router.post("/rvc/runtime/install/cancel")
def cancel_rvc_runtime_install(resources: ResourcesDep) -> dict:
    return resources.rvc_runtime.cancel()


@router.post("/models/import", status_code=201)
def import_local_model(
    resources: ResourcesDep,
    model_file: Annotated[UploadFile, File(...)],
    engine: Annotated[str, Form()] = "rvc",
    name: Annotated[str | None, Form()] = None,
    aux_file: Annotated[UploadFile | None, File()] = None,
) -> dict:
    engine = engine.strip().lower()
    if engine not in {"rvc", "uvr5"}:
        raise HTTPException(status_code=400, detail="不支持该模型类型")
    with resources.downloads.edit_files(engine):
        return import_model(engine, name, model_file, aux_file, resources.models.rvc, resources.models.separator)


@router.delete("/models/rvc/{model_id}", status_code=204)
def delete_rvc_model(resources: ResourcesDep, model_id: str) -> Response:
    if model_id == resources.models.rvc.BASE_MODEL_ID:
        raise HTTPException(status_code=400, detail="基础推理资源不可在此删除")
    with resources.downloads.edit_files("rvc"):
        try:
            resources.models.rvc.delete_model(model_id)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(status_code=204)


def _base_files(resources: Resources, model_id: str) -> BaseModelFiles:
    try:
        return resources.models.base_files(model_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/models/base/{model_id}/files")
def get_base_model_files(resources: ResourcesDep, model_id: str) -> dict:
    return _base_files(resources, model_id).describe()


@router.post("/models/base/{model_id}/import-file")
def import_base_model_file(
    resources: ResourcesDep,
    model_id: str,
    slot: Annotated[str, Form()],
    file: Annotated[UploadFile, File(...)],
) -> dict:
    info = _base_files(resources, model_id)
    try:
        target = info.upload_target(slot, file.filename or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    resources.downloads.cancel_by_model(model_id)
    with resources.downloads.edit_files(info.engine):
        store_base_file(file, target)
    payload = _base_files(resources, model_id).describe()
    payload["model"] = resources.models.find(model_id)
    return payload
