from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, HTTPException

from ..core.settings import (
    DESKTOP_PACKAGED,
    LOG_DIR,
    MODEL_ROOT,
    RUNTIME_ROOT,
    USER_CONFIG_PATH,
    get_disk_info,
    save_user_config,
)
from ..dependencies import ResourcesDep
from ..schemas import StoragePathsUpdate
from ..services import project_service

router = APIRouter()


def _validate_writable_dir(raw: str, label: str) -> Path:
    text = raw.strip()
    if not text:
        raise HTTPException(status_code=400, detail=f"{label}不能为空")
    target = Path(text).expanduser().resolve()
    try:
        target.mkdir(parents=True, exist_ok=True)
        probe = target / ".svs_write_probe"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"{label}不可写：{exc}") from exc
    return target


@router.get("/settings/paths")
def get_storage_paths() -> dict:
    return {
        "runtime_root": str(RUNTIME_ROOT),
        "model_root": str(MODEL_ROOT),
        "log_dir": str(LOG_DIR),
        "config_path": str(USER_CONFIG_PATH),
        "desktop_packaged": DESKTOP_PACKAGED,
        "disk": {
            "runtime": get_disk_info(RUNTIME_ROOT),
            "models": get_disk_info(MODEL_ROOT),
        },
        "requires_restart": False,
    }


@router.put("/settings/paths")
def update_storage_paths(payload: StoragePathsUpdate) -> dict:
    patch: dict[str, str] = {}
    next_runtime = RUNTIME_ROOT
    next_model = MODEL_ROOT
    if payload.runtime_root is not None:
        next_runtime = _validate_writable_dir(payload.runtime_root, "工程与缓存目录")
        patch["runtime_root"] = str(next_runtime)
    if payload.model_root is not None:
        next_model = _validate_writable_dir(payload.model_root, "模型存储目录")
        patch["model_root"] = str(next_model)
    if patch:
        save_user_config(patch)
    return {
        "runtime_root": str(next_runtime),
        "model_root": str(next_model),
        "log_dir": str(LOG_DIR),
        "config_path": str(USER_CONFIG_PATH),
        "desktop_packaged": DESKTOP_PACKAGED,
        "disk": {
            "runtime": get_disk_info(next_runtime),
            "models": get_disk_info(next_model),
        },
        "requires_restart": bool(patch),
    }


@router.post("/settings/cleanup-previews")
def cleanup_preview_cache(resources: ResourcesDep) -> dict:
    return project_service.cleanup_preview_cache(resources.database, resources.storage, resources.scheduler)
