from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import zipfile
from pathlib import Path
from typing import Annotated

from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .audio_separator_engine import AudioSeparatorEngine
from .audio_mixer import MIX_PRESETS, AudioMixer
from .conversion_service import (
    run_conversion_job,
    run_conversion_preview_job,
    run_rvc_conversion_job,
    run_rvc_conversion_preview_job,
)
from .db import Database
from .mixing_service import run_mixing_job
from .model_download_service import ModelDownloadManager
from .schemas import (
    ArtifactResponse,
    ConversionPreviewRequest,
    ConversionRequest,
    JobResponse,
    MixRequest,
    MixPreviewRequest,
    ProjectCreate,
    ProjectResponse,
    RealtimeStartRequest,
    RvcRealtimeStartRequest,
    SeparationRequest,
    TtsRequest,
)
from .realtime_service import (
    RealtimeRvcProcess,
    RealtimeSeedVcProcess,
    RealtimeWorkerError,
    close_idle_rvc_worker,
)
from .rvc_engine import RvcEngine, RvcModelNotFound, RvcUnavailable
from .rvc_runtime_installer import RvcRuntimeInstaller
from .seed_vc_engine import SeedVcEngine, SeedVcModelNotFound
from .separation_service import run_separation_job
from .tts_engine import CosyVoiceEngine
from .tts_service import run_tts_job
from .settings import (
    COSYVOICE_MODEL_ROOT,
    COSYVOICE_PYTHON,
    COSYVOICE_SOURCE,
    DATABASE_PATH,
    DESKTOP_PACKAGED,
    LOG_DIR,
    MODEL_ROOT,
    RVC_BASE_MODEL_ROOT,
    RVC_MODEL_ROOT,
    RVC_PYTHON,
    RUNTIME_ROOT,
    SEED_VC_MODEL_ROOT,
    SEED_VC_PYTHON,
    SEED_VC_SOURCE,
    USER_CONFIG_PATH,
    UVR5_MODEL_DIR,
    find_ffmpeg_path,
    get_disk_info,
    save_user_config,
)
from .storage import Storage


database = Database(DATABASE_PATH)
database.initialize()
storage = Storage(RUNTIME_ROOT)
separation_engine = AudioSeparatorEngine(UVR5_MODEL_DIR)
audio_mixer = AudioMixer()
seed_vc_engine = SeedVcEngine(
    model_root=SEED_VC_MODEL_ROOT,
    source_dir=SEED_VC_SOURCE,
    python_executable=SEED_VC_PYTHON,
)
rvc_engine = RvcEngine(
    model_root=RVC_MODEL_ROOT,
    base_model_root=RVC_BASE_MODEL_ROOT,
    python_executable=RVC_PYTHON,
)
tts_engine = CosyVoiceEngine(
    model_root=COSYVOICE_MODEL_ROOT,
    source_dir=COSYVOICE_SOURCE,
    python_executable=COSYVOICE_PYTHON,
)
model_download_manager = ModelDownloadManager(
    {"seedvc": seed_vc_engine, "rvc": rvc_engine, "cosyvoice": tts_engine, "uvr5": separation_engine}
)
rvc_runtime_installer = RvcRuntimeInstaller(
    on_installed=lambda py_exe: rvc_engine.reload_runtime(py_exe),
    get_current_python=lambda: rvc_engine.python_executable,
    is_runtime_ready=lambda: rvc_engine._runtime_available(),
    get_runtime_error=lambda: rvc_engine._runtime_error,
)
realtime_session_lock = asyncio.Lock()
_seed_vc_device_cache: bool | None = None
_seed_vc_device_lock = threading.Lock()

app = FastAPI(title="Song Voice Studio API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("shutdown")
async def _shutdown_realtime_workers() -> None:
    await close_idle_rvc_worker()


def _with_download_url(artifact: dict) -> dict:
    return {
        **artifact,
        "download_url": artifact.get("download_url") or f"/api/v1/artifacts/{artifact['id']}/download",
    }


def _query_gpu_telemetry() -> dict:
    if shutil.which("nvidia-smi"):
        try:
            proc = subprocess.run(
                [
                    "nvidia-smi",
                    "--query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu",
                    "--format=csv,noheader,nounits",
                ],
                capture_output=True,
                text=True,
                timeout=1.5,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                parts = [p.strip() for p in proc.stdout.strip().splitlines()[0].split(",")]
                if len(parts) >= 5:
                    return {
                        "available": True,
                        "name": parts[0],
                        "vram_used_mb": int(float(parts[1])),
                        "vram_total_mb": int(float(parts[2])),
                        "utilization_pct": int(float(parts[3])),
                        "temperature_c": int(float(parts[4])),
                    }
        except Exception:
            pass

    gpu_available = False
    gpu_name = None
    vram_used_mb = None
    vram_total_mb = None
    try:
        import torch

        gpu_available = bool(torch.cuda.is_available())
        if gpu_available:
            gpu_name = torch.cuda.get_device_name(0)
            free_b, total_b = torch.cuda.mem_get_info(0)
            vram_total_mb = round(total_b / (1024 * 1024))
            vram_used_mb = round((total_b - free_b) / (1024 * 1024))
        elif hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            gpu_available = True
            gpu_name = "Apple GPU (MPS)"
    except Exception:
        pass

    return {
        "available": gpu_available,
        "name": gpu_name,
        "vram_used_mb": vram_used_mb,
        "vram_total_mb": vram_total_mb,
        "utilization_pct": None,
        "temperature_c": None,
    }


def _seed_vc_device_available() -> bool:
    """Check the accelerator from the same Python environment as the worker."""
    global _seed_vc_device_cache
    if _seed_vc_device_cache is not None:
        return _seed_vc_device_cache
    with _seed_vc_device_lock:
        if _seed_vc_device_cache is not None:
            return _seed_vc_device_cache
        try:
            proc = subprocess.run(
                [
                    str(seed_vc_engine.python_executable),
                    "-c",
                    (
                        "import torch; "
                        "mps = hasattr(torch.backends, 'mps') and torch.backends.mps.is_available(); "
                        "print('1' if torch.cuda.is_available() or mps else '0')"
                    ),
                ],
                cwd=str(seed_vc_engine.model_root),
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
        except (OSError, subprocess.SubprocessError):
            _seed_vc_device_cache = False
            return False
        _seed_vc_device_cache = proc.returncode == 0 and proc.stdout.strip().splitlines()[-1:] == ["1"]
        return _seed_vc_device_cache


@app.get("/api/v1/health")
def get_health() -> dict:
    return {
        "status": "ok",
        "version": "0.1.0",
        "desktop_packaged": DESKTOP_PACKAGED,
    }


@app.get("/api/v1/system")
def get_system_runtime() -> dict:
    gpu = _query_gpu_telemetry()

    disk_free_gb = None
    try:
        disk_free_gb = round(shutil.disk_usage(RUNTIME_ROOT).free / (1024**3), 1)
    except Exception:
        pass

    realtime = seed_vc_engine.realtime_capabilities(gpu_available=_seed_vc_device_available())
    tts = tts_engine.capabilities(gpu_available=bool(gpu["available"]))
    rvc = rvc_engine.capabilities(gpu_available=bool(gpu["available"]))
    rvc_realtime = rvc_engine.realtime_capabilities()
    ffmpeg_path = find_ffmpeg_path()
    vram_total = gpu.get("vram_total_mb") or 0
    return {
        "mode": "desktop",
        "runtime_mode": "desktop",
        "storage": "local_filesystem",
        "queue": "local",
        "gpu": gpu,
        "engines": {
            "uvr5": "audio-separator",
            "seedvc": "Seed-VC",
            "rvc": "RVC",
            "cosyvoice": "CosyVoice3",
        },
        "capabilities": {
            "uvr5_separation": True,
            "seedvc_conversion": True,
            "seedvc_preview": True,
            "rvc_conversion": rvc["available"],
            "audio_mixing": True,
            "realtime_mic": realtime["available"],
            "seedvc_realtime": realtime["available"],
            "rvc_realtime": rvc_realtime["available"],
            "tts": tts["available"],
            "cosyvoice_tts": tts["available"],
            "local_filesystem": True,
            "mix_presets": True,
            "mix_preview": True,
        },
        "storage_root": str(RUNTIME_ROOT),
        "model_root": str(MODEL_ROOT),
        "log_dir": str(LOG_DIR),
        "disk_free_gb": disk_free_gb,
        "diagnostics": {
            "cuda_ready": bool(gpu.get("available")),
            "gpu_vram_ok": bool(gpu.get("available")) and vram_total >= 5500,
            "ffmpeg_available": bool(ffmpeg_path),
            "ffmpeg_path": ffmpeg_path,
            "desktop_packaged": DESKTOP_PACKAGED,
            "rvc": rvc,
        },
    }


class StoragePathsUpdate(BaseModel):
    runtime_root: str | None = None
    model_root: str | None = None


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


@app.get("/api/v1/settings/paths")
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


@app.put("/api/v1/settings/paths")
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


@app.post("/api/v1/settings/cleanup-previews")
def cleanup_preview_cache() -> dict:
    projects_dir = RUNTIME_ROOT / "projects"
    deleted_files = 0
    freed_bytes = 0
    if projects_dir.is_dir():
        for preview_dir in projects_dir.glob("*/preview"):
            if not preview_dir.is_dir():
                continue
            for item in preview_dir.iterdir():
                if item.is_file():
                    try:
                        size = item.stat().st_size
                        item.unlink()
                        deleted_files += 1
                        freed_bytes += size
                    except OSError:
                        pass
    return {
        "deleted_files": deleted_files,
        "freed_bytes": freed_bytes,
        "freed_mb": round(freed_bytes / (1024 * 1024), 2),
    }


@app.get("/api/v1/realtime/capabilities")
def get_realtime_capabilities() -> dict:
    return seed_vc_engine.realtime_capabilities(gpu_available=_seed_vc_device_available())


@app.get("/api/v1/realtime/rvc/capabilities")
def get_rvc_realtime_capabilities() -> dict:
    return rvc_engine.realtime_capabilities()


@app.get("/api/v1/tts/capabilities")
def get_tts_capabilities() -> dict:
    gpu = _query_gpu_telemetry()
    return tts_engine.capabilities(gpu_available=bool(gpu["available"]))


@app.websocket("/api/v1/realtime/seedvc")
async def realtime_seedvc(websocket: WebSocket) -> None:
    await websocket.accept()
    if realtime_session_lock.locked():
        await websocket.send_json(
            {
                "type": "error",
                "code": "REALTIME_SESSION_BUSY",
                "message": "当前已有一个 Seed-VC 实时会话，请先停止它",
            }
        )
        await websocket.close(code=1013)
        return

    process: RealtimeSeedVcProcess | None = None
    try:
        async with realtime_session_lock:
            first_message = await websocket.receive_json()
            request = RealtimeStartRequest.model_validate(first_message)
            if not _seed_vc_device_available():
                await websocket.send_json(
                    {
                        "type": "error",
                        "code": "GPU_NOT_AVAILABLE",
                        "message": "Seed-VC 实时变声需要 CUDA 或 Apple MPS 设备",
                    }
                )
                await websocket.close(code=1013)
                return
            reference_artifact = database.get_artifact(request.reference_artifact_id)
            if not reference_artifact or reference_artifact["kind"] != "reference":
                await websocket.send_json(
                    {
                        "type": "error",
                        "code": "REFERENCE_ARTIFACT_NOT_FOUND",
                        "message": "reference_artifact_id 必须指向已上传的 reference 产物",
                    }
                )
                await websocket.close(code=1008)
                return
            reference_path = storage.path_for_key(reference_artifact["storage_key"])
            if not reference_path.is_file():
                await websocket.send_json(
                    {
                        "type": "error",
                        "code": "REFERENCE_FILE_NOT_FOUND",
                        "message": "参考音频文件不存在",
                    }
                )
                await websocket.close(code=1008)
                return

            process = RealtimeSeedVcProcess(seed_vc_engine, reference_path, request)
            ready = await process.start()
            await websocket.send_json(
                {
                    "type": "ready",
                    "model_id": process.model_id,
                    "mode": "realtime" if process.definition.get("realtime_capable") else "experimental_fallback",
                    **ready,
                }
            )

            while True:
                message = await websocket.receive()
                if message["type"] == "websocket.disconnect":
                    break
                if message.get("bytes") is not None:
                    output, metrics = await process.process_frame(message["bytes"])
                    await websocket.send_bytes(output)
                    await websocket.send_json(metrics)
                    continue
                if message.get("text") is None:
                    continue
                try:
                    command = json.loads(message["text"])
                except json.JSONDecodeError:
                    await websocket.send_json(
                        {"type": "error", "code": "INVALID_COMMAND", "message": "实时会话命令不是有效 JSON"}
                    )
                    continue
                command_type = command.get("type")
                if command_type == "stop":
                    await process.stop()
                    await websocket.send_json({"type": "stopped"})
                    break
                if command_type == "ping":
                    await websocket.send_json({"type": "pong"})
                    continue
                await websocket.send_json(
                    {"type": "error", "code": "INVALID_COMMAND", "message": "不支持的实时会话命令"}
                )
    except WebSocketDisconnect:
        pass
    except SeedVcModelNotFound:
        try:
            await websocket.send_json(
                {
                    "type": "error",
                    "code": "REALTIME_MODEL_NOT_FOUND",
                    "message": "指定的 Seed-VC 实时模型不可用",
                }
            )
            await websocket.close(code=1008)
        except Exception:
            pass
    except RealtimeWorkerError as exc:
        try:
            await websocket.send_json({"type": "error", "code": "REALTIME_WORKER_FAILED", "message": str(exc)})
            await websocket.close(code=1011)
        except Exception:
            pass
    except Exception as exc:
        try:
            await websocket.send_json({"type": "error", "code": "REALTIME_SESSION_FAILED", "message": str(exc)})
            await websocket.close(code=1011)
        except Exception:
            pass
    finally:
        if process is not None:
            await process.close()


@app.websocket("/api/v1/realtime/rvc")
async def realtime_rvc(websocket: WebSocket) -> None:
    await websocket.accept()
    if realtime_session_lock.locked():
        await websocket.send_json(
            {
                "type": "error",
                "code": "REALTIME_SESSION_BUSY",
                "message": "当前已有一个实时变声会话，请先停止它",
            }
        )
        await websocket.close(code=1013)
        return

    process: RealtimeRvcProcess | None = None
    try:
        async with realtime_session_lock:
            first_message = await websocket.receive_json()
            request = RvcRealtimeStartRequest.model_validate(first_message)
            capabilities = rvc_engine.realtime_capabilities()
            if not capabilities["available"]:
                await websocket.send_json(
                    {
                        "type": "error",
                        "code": "RVC_REALTIME_UNAVAILABLE",
                        "message": capabilities.get("reason") or "RVC 实时推理环境未就绪",
                    }
                )
                await websocket.close(code=1013)
                return

            process = RealtimeRvcProcess(rvc_engine, request)
            ready = await process.start()
            await websocket.send_json(
                {
                    "type": "ready",
                    "engine": "rvc",
                    "model_id": process.model_id,
                    "mode": "realtime",
                    **ready,
                }
            )

            while True:
                message = await websocket.receive()
                if message["type"] == "websocket.disconnect":
                    break
                if message.get("bytes") is not None:
                    output, metrics = await process.process_frame(message["bytes"])
                    await websocket.send_bytes(output)
                    await websocket.send_json(metrics)
                    continue
                if message.get("text") is None:
                    continue
                try:
                    command = json.loads(message["text"])
                except json.JSONDecodeError:
                    await websocket.send_json(
                        {"type": "error", "code": "INVALID_COMMAND", "message": "实时会话命令不是有效 JSON"}
                    )
                    continue
                command_type = command.get("type")
                if command_type == "stop":
                    await process.stop()
                    await websocket.send_json({"type": "stopped"})
                    break
                if command_type == "ping":
                    await websocket.send_json({"type": "pong"})
                    continue
                await websocket.send_json(
                    {"type": "error", "code": "INVALID_COMMAND", "message": "不支持的实时会话命令"}
                )
    except WebSocketDisconnect:
        pass
    except RvcModelNotFound as exc:
        try:
            await websocket.send_json(
                {"type": "error", "code": "RVC_REALTIME_MODEL_NOT_FOUND", "message": str(exc)}
            )
            await websocket.close(code=1008)
        except Exception:
            pass
    except RealtimeWorkerError as exc:
        try:
            await websocket.send_json({"type": "error", "code": "REALTIME_WORKER_FAILED", "message": str(exc)})
            await websocket.close(code=1011)
        except Exception:
            pass
    except Exception as exc:
        try:
            await websocket.send_json({"type": "error", "code": "REALTIME_SESSION_FAILED", "message": str(exc)})
            await websocket.close(code=1011)
        except Exception:
            pass
    finally:
        if process is not None:
            await process.close()


@app.get("/api/v1/models")
def list_models(engine: str | None = None, status: str | None = None) -> dict:
    if engine == "uvr5":
        items = separation_engine.list_models()
    elif engine == "seedvc":
        items = seed_vc_engine.list_models()
    elif engine == "rvc":
        items = rvc_engine.list_models()
    elif engine in {"cosyvoice", "tts"}:
        items = tts_engine.list_models()
    elif engine in (None, ""):
        items = (
            separation_engine.list_models()
            + seed_vc_engine.list_models()
            + rvc_engine.list_models()
            + tts_engine.list_models()
        )
    else:
        items = []
    if status:
        items = [item for item in items if item.get("status") == status]
    return {"items": items}


@app.get("/api/v1/models/catalog")
def list_model_catalog(engine: str | None = None, status: str | None = None) -> dict:
    """Return installed and downloadable model definitions for the model manager."""
    items = (
        separation_engine.catalog_models()
        + seed_vc_engine.catalog_models()
        + rvc_engine.catalog_models()
        + tts_engine.catalog_models()
    )
    jobs = model_download_manager.list()
    latest_jobs: dict[str, dict] = {}
    for job in jobs:
        previous = latest_jobs.get(job["model_id"])
        if previous is None or job["started_at"] > previous["started_at"]:
            latest_jobs[job["model_id"]] = job
    for item in items:
        job = latest_jobs.get(item["id"])
        if not job:
            continue
        if job["status"] == "cancelled":
            item["download_job_id"] = None
            item["download_progress"] = 0.0
            item["download_error"] = None
            continue
        item["download_job_id"] = job["id"]
        item["download_progress"] = job["progress"]
        item["download_error"] = job["error"]
        if job["status"] == "downloading":
            item["status"] = "downloading"
        elif job["status"] == "error" and item.get("status") != "ready":
            item["status"] = "error"
    if engine:
        items = [item for item in items if item.get("engine") == engine]
    if status:
        items = [item for item in items if item.get("status") == status]
    return {"items": items}


@app.post("/api/v1/models/{model_id}/download", status_code=202)
def start_model_download(model_id: str) -> dict:
    catalog_items = (
        separation_engine.catalog_models()
        + seed_vc_engine.catalog_models()
        + rvc_engine.catalog_models()
        + tts_engine.catalog_models()
    )
    catalog_item = next((item for item in catalog_items if item["id"] == model_id), None)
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
    return model_download_manager.start(model_id, catalog_item["engine"])


@app.get("/api/v1/models/downloads/{job_id}")
def get_model_download(job_id: str) -> dict:
    job = model_download_manager.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="模型下载任务不存在")
    return job


@app.post("/api/v1/models/downloads/{job_id}/cancel")
def cancel_model_download(job_id: str) -> dict:
    job = model_download_manager.cancel(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="模型下载任务不存在")
    return job


@app.post("/api/v1/models/{model_id}/download/cancel")
def cancel_model_download_by_model(model_id: str) -> dict:
    job = model_download_manager.cancel_by_model(model_id)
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


@app.get("/api/v1/rvc/runtime")
def get_rvc_runtime_status() -> dict:
    return rvc_runtime_installer.get_status()


@app.post("/api/v1/rvc/runtime/install", status_code=202)
def install_rvc_runtime() -> dict:
    return rvc_runtime_installer.start()


@app.post("/api/v1/rvc/runtime/install/cancel")
def cancel_rvc_runtime_install() -> dict:
    return rvc_runtime_installer.cancel()


def _safe_filename(raw_name: str | None, fallback: str) -> str:
    clean = Path(raw_name or fallback).name.strip()
    clean = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", clean)
    return clean or fallback


def _safe_slug(raw: str) -> str:
    slug = re.sub(r'[<>:"/\\|?*\x00-\x1f\s]+', "_", raw.strip()).strip("._")
    if not slug or slug.lower() == "base_model":
        slug = "custom_rvc_voice"
    return slug[:80]


async def _write_upload_atomic(upload: UploadFile, destination: Path) -> Path:
    destination.parent.mkdir(parents=True, exist_ok=True)
    temp_path = destination.with_name(destination.name + ".part")
    try:
        with temp_path.open("wb") as out:
            while chunk := await upload.read(1024 * 1024):
                out.write(chunk)
        temp_path.replace(destination)
        return destination
    finally:
        if temp_path.exists():
            temp_path.unlink(missing_ok=True)


@app.post("/api/v1/models/import", status_code=201)
async def import_local_model(
    engine: Annotated[str, Form()] = "rvc",
    name: Annotated[str | None, Form()] = None,
    model_file: Annotated[UploadFile, File(...)] = ...,
    aux_file: Annotated[UploadFile | None, File()] = None,
) -> dict:
    normalized_engine = engine.strip().lower()
    raw_model_name = _safe_filename(model_file.filename, "model.bin")
    suffix = Path(raw_model_name).suffix.lower()

    if normalized_engine == "rvc":
        if suffix not in {".pth", ".zip"}:
            raise HTTPException(status_code=400, detail="RVC 模型导入仅支持 .pth 权重文件或包含 .pth/.index 的 .zip 压缩包")

        folder_name = _safe_slug(name or Path(raw_model_name).stem)
        target_dir = (rvc_engine.model_root / folder_name).resolve()
        if not target_dir.is_relative_to(rvc_engine.model_root) or target_dir == rvc_engine.base_model_root:
            raise HTTPException(status_code=400, detail="非法的 RVC 模型目录名")
        target_dir.mkdir(parents=True, exist_ok=True)

        saved_pth: Path | None = None
        if suffix == ".zip":
            with tempfile.TemporaryDirectory() as tmpdir:
                zip_path = Path(tmpdir) / raw_model_name
                await _write_upload_atomic(model_file, zip_path)
                try:
                    with zipfile.ZipFile(zip_path, "r") as zf:
                        members = [
                            info
                            for info in zf.infolist()
                            if not info.is_dir()
                            and not any(p.startswith(".") or p == "__MACOSX" for p in Path(info.filename).parts)
                        ]
                        pth_members = [m for m in members if Path(m.filename).suffix.lower() == ".pth"]
                        idx_members = [m for m in members if Path(m.filename).suffix.lower() == ".index"]
                        if not pth_members:
                            raise HTTPException(status_code=400, detail="ZIP 压缩包内未找到 .pth 模型文件")
                        chosen_pth = pth_members[0]
                        pth_out = target_dir / _safe_filename(Path(chosen_pth.filename).name, f"{folder_name}.pth")
                        with zf.open(chosen_pth, "r") as src, pth_out.open("wb") as dst:
                            shutil.copyfileobj(src, dst, length=1024 * 1024)
                        saved_pth = pth_out
                        if idx_members:
                            chosen_idx = idx_members[0]
                            idx_out = target_dir / _safe_filename(Path(chosen_idx.filename).name, f"{folder_name}.index")
                            with zf.open(chosen_idx, "r") as src, idx_out.open("wb") as dst:
                                shutil.copyfileobj(src, dst, length=1024 * 1024)
                except zipfile.BadZipFile as exc:
                    raise HTTPException(status_code=400, detail="上传的 ZIP 文件已损坏或格式无效") from exc
        else:
            saved_pth = await _write_upload_atomic(model_file, target_dir / raw_model_name)

        if aux_file and aux_file.filename:
            aux_name = _safe_filename(aux_file.filename, "added.index")
            if Path(aux_name).suffix.lower() != ".index":
                raise HTTPException(status_code=400, detail="RVC 附加文件仅支持 .index 索引文件")
            await _write_upload_atomic(aux_file, target_dir / aux_name)

        catalog = rvc_engine.catalog_models()
        expected_rel = saved_pth.relative_to(rvc_engine.model_root).as_posix() if saved_pth else ""
        matched = next((m for m in catalog if expected_rel in (m.get("files") or [])), None)
        return {
            "engine": "rvc",
            "model": matched,
            "items": catalog,
        }

    if normalized_engine == "uvr5":
        if suffix not in {".onnx", ".ckpt"}:
            raise HTTPException(status_code=400, detail="UVR5 模型导入仅支持 .onnx 或 .ckpt 权重文件")
        saved_path = await _write_upload_atomic(model_file, separation_engine.model_dir / raw_model_name)
        if aux_file and aux_file.filename:
            aux_name = _safe_filename(aux_file.filename, f"{saved_path.stem}.yaml")
            if Path(aux_name).suffix.lower() not in {".yaml", ".yml"}:
                raise HTTPException(status_code=400, detail="UVR5 配置文件仅支持 .yaml / .yml")
            # Keep .ckpt and .yaml stem aligned for audio-separator discovery
            target_yaml_name = f"{saved_path.stem}.yaml" if suffix == ".ckpt" else aux_name
            await _write_upload_atomic(aux_file, separation_engine.model_dir / target_yaml_name)
        elif suffix == ".ckpt" and not saved_path.with_suffix(".yaml").is_file():
            raise HTTPException(status_code=400, detail="导入 .ckpt 格式的 UVR5 模型时，请同时选择配套的 .yaml 配置文件")

        catalog = separation_engine.catalog_models()
        matched = next((m for m in catalog if raw_model_name in (m.get("files") or [])), None)
        return {
            "engine": "uvr5",
            "model": matched,
            "items": catalog,
        }

    raise HTTPException(status_code=400, detail=f"暂不支持在线导入引擎类型：{engine}")


@app.delete("/api/v1/models/rvc/{model_id}", status_code=204)
def delete_rvc_model(model_id: str) -> Response:
    if model_id == rvc_engine.BASE_MODEL_ID:
        raise HTTPException(status_code=400, detail="基础推理资源不可在此删除")
    try:
        _, model_path, index_path = rvc_engine.resolve_model(model_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    model_path = model_path.resolve()
    if not model_path.is_relative_to(rvc_engine.model_root) or model_path.is_relative_to(rvc_engine.base_model_root):
        raise HTTPException(status_code=400, detail="目标模型不在允许删除的 RVC 目录中")

    parent_dir = model_path.parent
    model_path.unlink(missing_ok=True)
    if index_path and index_path.is_file() and index_path.resolve().is_relative_to(rvc_engine.model_root):
        index_path.unlink(missing_ok=True)
    if parent_dir != rvc_engine.model_root and parent_dir.is_dir():
        try:
            if not any(parent_dir.iterdir()):
                parent_dir.rmdir()
        except OSError:
            pass
    return Response(status_code=204)


def _resolve_base_model_slots(model_id: str) -> dict:
    """Return whitelisted file slots (slot -> target Path) for any base model."""
    if model_id in separation_engine.MODEL_DEFINITIONS:
        defn = separation_engine.MODEL_DEFINITIONS[model_id]
        slots = [
            {
                "slot": fname,
                "filename": fname,
                "label": "模型权重" if fname.endswith((".ckpt", ".onnx")) else "配置文件",
                "target": (separation_engine.model_dir / fname).resolve(),
                "current": (separation_engine.model_dir / fname).resolve(),
            }
            for fname in defn["files"]
        ]
        return {
            "model_id": model_id,
            "engine": "uvr5",
            "name": defn["name"],
            "target_root": str(separation_engine.model_dir),
            "slots": slots,
        }

    if model_id == rvc_engine.BASE_MODEL_ID:
        defn = rvc_engine.MODEL_DEFINITIONS[model_id]
        slots = [
            {
                "slot": fname,
                "filename": fname,
                "label": "特征提取模型 (HuBERT)" if "hubert" in fname.lower() else "基频提取模型 (RMVPE)",
                "target": (rvc_engine.base_model_root / fname).resolve(),
                "current": (rvc_engine.base_model_root / fname).resolve(),
            }
            for fname in defn["required_files"]
        ]
        return {
            "model_id": model_id,
            "engine": "rvc",
            "name": defn["name"],
            "target_root": str(rvc_engine.base_model_root),
            "slots": slots,
        }

    if model_id in seed_vc_engine.MODEL_DEFINITIONS:
        defn = seed_vc_engine.MODEL_DEFINITIONS[model_id]
        found_ckpt, found_cfg = seed_vc_engine._find_model_files(defn)
        default_ckpt_dir = seed_vc_engine.checkpoint_root / "modelscope-seedvc" / "Seed-VC"
        slots = [
            {
                "slot": defn["checkpoint"],
                "filename": defn["checkpoint"],
                "label": "主权重 (.pth)",
                "target": (found_ckpt or (default_ckpt_dir / defn["checkpoint"])).resolve(),
                "current": (found_ckpt or (default_ckpt_dir / defn["checkpoint"])).resolve(),
            },
            {
                "slot": defn["config"],
                "filename": defn["config"],
                "label": "配置文件 (.yml)",
                "target": (found_cfg or (default_ckpt_dir / defn["config"])).resolve(),
                "current": (found_cfg or (default_ckpt_dir / defn["config"])).resolve(),
            },
        ]
        for rel in seed_vc_engine.MODEL_LOCAL_REQUIREMENTS.get(model_id, ()):
            p = (seed_vc_engine.model_root / rel).resolve()
            slots.append(
                {
                    "slot": rel,
                    "filename": Path(rel).name,
                    "label": "推理依赖",
                    "target": p,
                    "current": p,
                }
            )
        return {
            "model_id": model_id,
            "engine": "seedvc",
            "name": defn["name"],
            "target_root": str(seed_vc_engine.model_root),
            "slots": slots,
        }

    if model_id in tts_engine.MODEL_DEFINITIONS:
        defn = tts_engine.MODEL_DEFINITIONS[model_id]
        base_dir = (tts_engine.model_root / defn["directory"]).resolve()
        slots = [
            {
                "slot": rel,
                "filename": Path(rel).name,
                "label": "CosyVoice3 文件",
                "target": (base_dir / rel).resolve(),
                "current": (base_dir / rel).resolve(),
            }
            for rel in defn["required_files"]
        ]
        return {
            "model_id": model_id,
            "engine": "cosyvoice",
            "name": defn["name"],
            "target_root": str(base_dir),
            "slots": slots,
        }

    raise HTTPException(status_code=404, detail=f"未找到基础模型定义：{model_id}")


def _serialize_base_model_slots(info: dict) -> dict:
    files_out = []
    for s in info["slots"]:
        cur: Path = s["current"]
        exists = cur.is_file() and cur.stat().st_size > 0
        files_out.append(
            {
                "slot": s["slot"],
                "filename": s["filename"],
                "label": s["label"],
                "exists": exists,
                "size_bytes": cur.stat().st_size if exists else None,
            }
        )
    return {
        "model_id": info["model_id"],
        "engine": info["engine"],
        "name": info["name"],
        "target_root": info["target_root"],
        "files": files_out,
        "ready_count": sum(1 for f in files_out if f["exists"]),
        "total_count": len(files_out),
    }


@app.get("/api/v1/models/base/{model_id}/files")
def get_base_model_files(model_id: str) -> dict:
    return _serialize_base_model_slots(_resolve_base_model_slots(model_id))


@app.post("/api/v1/models/base/{model_id}/import-file")
async def import_base_model_file(
    model_id: str,
    slot: Annotated[str, Form()],
    file: Annotated[UploadFile, File(...)],
) -> dict:
    info = _resolve_base_model_slots(model_id)
    matched = next((s for s in info["slots"] if s["slot"] == slot), None)
    if not matched:
        raise HTTPException(status_code=400, detail=f"无效的目标文件槽位：{slot}")

    target_path: Path = matched["target"]
    expected_ext = target_path.suffix.lower()
    uploaded_ext = Path(file.filename or "").suffix.lower()
    if expected_ext and uploaded_ext and uploaded_ext != expected_ext:
        # Allow .yml / .yaml interchangeably
        if not ({expected_ext, uploaded_ext} <= {".yml", ".yaml"}):
            raise HTTPException(
                status_code=400,
                detail=f"文件格式不匹配：槽位 {matched['filename']} 需要 {expected_ext} 文件，但上传了 {uploaded_ext}",
            )

    model_download_manager.cancel_by_model(model_id)
    await _write_upload_atomic(file, target_path)
    updated_info = _resolve_base_model_slots(model_id)
    payload = _serialize_base_model_slots(updated_info)
    catalog_items = (
        separation_engine.catalog_models()
        + seed_vc_engine.catalog_models()
        + rvc_engine.catalog_models()
        + tts_engine.catalog_models()
    )
    payload["model"] = next((item for item in catalog_items if item["id"] == model_id), None)
    return payload


@app.get("/api/v1/mix/presets")
def list_mix_presets() -> dict:
    return {
        "items": [
            {
                "id": "standard",
                "name": "标准",
                "description": "只按人声和音乐音量混合",
                "defaults": MIX_PRESETS["standard"],
            },
            {
                "id": "natural",
                "name": "自然融合",
                "description": "自动平衡音量，让音乐在人声出现时稍微退后",
                "defaults": MIX_PRESETS["natural"],
            },
            {
                "id": "clear",
                "name": "人声清楚",
                "description": "让人声更容易听清",
                "defaults": MIX_PRESETS["clear"],
            },
            {
                "id": "soft",
                "name": "柔和",
                "description": "让人声更柔和，保留更多音乐氛围",
                "defaults": MIX_PRESETS["soft"],
            },
        ],
        "controls": {
            "vocal_gain_db": {"min": -24, "max": 24, "step": 0.5},
            "instrumental_gain_db": {"min": -24, "max": 24, "step": 0.5},
            "clarity": {"min": 0, "max": 1, "step": 0.01},
            "naturalness": {"min": 0, "max": 1, "step": 0.01},
            "ducking_db": {"min": 0, "max": 12, "step": 0.5},
        },
    }


@app.post("/api/v1/projects", response_model=ProjectResponse, status_code=201)
def create_project(payload: ProjectCreate) -> dict:
    return database.create_project(payload.name, payload.mode)


@app.get("/api/v1/projects")
def list_projects(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    status: str | None = None,
) -> dict:
    items, total = database.list_projects(page=page, page_size=page_size, status=status)
    return {"items": items, "page": page, "page_size": page_size, "total": total}


@app.get("/api/v1/projects/{project_id}", response_model=ProjectResponse)
def get_project(project_id: str) -> dict:
    project = database.get_project(project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


@app.delete("/api/v1/projects/{project_id}", status_code=204)
def delete_project(project_id: str) -> Response:
    ensure_project(project_id)
    storage.delete_project(project_id)
    database.delete_project(project_id)
    return Response(status_code=204)


@app.post("/api/v1/projects/{project_id}/source", response_model=ArtifactResponse, status_code=201)
async def upload_source(project_id: str, file: Annotated[UploadFile, File(...)]) -> dict:
    ensure_project(project_id)
    try:
        values = await storage.save_upload(project_id, file)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _with_download_url(database.create_artifact(project_id, values))


@app.post("/api/v1/projects/{project_id}/reference", response_model=ArtifactResponse, status_code=201)
async def upload_reference(project_id: str, file: Annotated[UploadFile, File(...)]) -> dict:
    ensure_project(project_id)
    try:
        values = await storage.save_upload(project_id, file, kind="reference")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _with_download_url(database.create_artifact(project_id, values))


@app.post("/api/v1/projects/{project_id}/separation", response_model=JobResponse, status_code=202)
def start_separation(
    project_id: str,
    payload: SeparationRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    ensure_project(project_id)
    if not database.get_source_artifact(project_id):
        raise HTTPException(status_code=409, detail="Upload source audio before starting separation")
    try:
        separation_engine.resolve_model(payload.model_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    job = database.create_job(project_id, "separation", "audio-separator")
    background_tasks.add_task(
        run_separation_job,
        database,
        storage,
        separation_engine,
        project_id,
        job["id"],
        payload.model_dump(),
    )
    return job


@app.post("/api/v1/projects/{project_id}/conversion", response_model=JobResponse, status_code=202)
def start_conversion(
    project_id: str,
    payload: ConversionRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    ensure_project(project_id)
    if payload.engine == "rvc":
        vocal_artifact = database.get_project_artifact(project_id, payload.vocal_artifact_id)
        if not vocal_artifact or vocal_artifact["kind"] not in {"vocals", "converted_vocal", "tts"}:
            raise HTTPException(status_code=400, detail="vocal_artifact_id 必须指向当前项目的人声或 TTS 产物")
        try:
            rvc_engine.validate_request(
                payload.voice_model_id,
                payload.index_model_id,
                payload.f0_method,
            )
        except (FileNotFoundError, RvcUnavailable) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        job = database.create_job(project_id, "voice_conversion", "rvc")
        background_tasks.add_task(
            run_rvc_conversion_job,
            database,
            storage,
            rvc_engine,
            project_id,
            job["id"],
            payload.model_dump(),
        )
        return job
    if payload.engine != "seedvc":
        raise HTTPException(status_code=400, detail="当前后端只支持 Seed-VC 转换")

    vocal_artifact = database.get_project_artifact(project_id, payload.vocal_artifact_id)
    if not vocal_artifact or vocal_artifact["kind"] not in {"vocals", "tts"}:
        raise HTTPException(status_code=400, detail="vocal_artifact_id 必须指向当前项目的人声或 TTS 产物")
    if not payload.reference_artifact_id:
        raise HTTPException(status_code=400, detail="Seed-VC 转换需要 reference_artifact_id")
    reference_artifact = database.get_project_artifact(project_id, payload.reference_artifact_id)
    if not reference_artifact or reference_artifact["kind"] != "reference":
        raise HTTPException(status_code=400, detail="reference_artifact_id 必须指向当前项目的 reference 产物")
    try:
        seed_vc_engine.resolve_model(payload.voice_model_id, payload.f0_condition)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    job = database.create_job(project_id, "voice_conversion", "seedvc")
    background_tasks.add_task(
        run_conversion_job,
        database,
        storage,
        seed_vc_engine,
        project_id,
        job["id"],
        payload.model_dump(),
    )
    return job


@app.post("/api/v1/projects/{project_id}/conversion/preview", response_model=JobResponse, status_code=202)
def start_conversion_preview(
    project_id: str,
    payload: ConversionPreviewRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    ensure_project(project_id)
    if payload.engine == "rvc":
        vocal_artifact = database.get_project_artifact(project_id, payload.vocal_artifact_id)
        if not vocal_artifact or vocal_artifact["kind"] not in {"vocals", "converted_vocal", "tts"}:
            raise HTTPException(status_code=400, detail="vocal_artifact_id 必须指向当前项目的人声产物")
        try:
            rvc_engine.validate_request(
                payload.voice_model_id,
                payload.index_model_id,
                payload.f0_method,
            )
        except (FileNotFoundError, RvcUnavailable) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        job = database.create_job(project_id, "voice_conversion", "rvc-preview")
        background_tasks.add_task(
            run_rvc_conversion_preview_job,
            database,
            storage,
            rvc_engine,
            project_id,
            job["id"],
            payload.model_dump(),
        )
        return job
    if payload.engine != "seedvc":
        raise HTTPException(status_code=400, detail="当前后端只支持 Seed-VC 试听")
    if payload.segment_end_ms <= payload.segment_start_ms:
        raise HTTPException(status_code=400, detail="试听终点必须晚于试听起点")

    vocal_artifact = database.get_project_artifact(project_id, payload.vocal_artifact_id)
    if not vocal_artifact or vocal_artifact["kind"] not in {"vocals", "converted_vocal", "tts"}:
        raise HTTPException(status_code=400, detail="vocal_artifact_id 必须指向当前项目的人声产物")
    if not payload.reference_artifact_id:
        raise HTTPException(status_code=400, detail="Seed-VC 试听需要 reference_artifact_id")
    reference_artifact = database.get_project_artifact(project_id, payload.reference_artifact_id)
    if not reference_artifact or reference_artifact["kind"] != "reference":
        raise HTTPException(status_code=400, detail="reference_artifact_id 必须指向当前项目的 reference 产物")
    try:
        seed_vc_engine.resolve_model(payload.voice_model_id, payload.f0_condition)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    job = database.create_job(project_id, "voice_conversion", "seedvc-preview")
    background_tasks.add_task(
        run_conversion_preview_job,
        database,
        storage,
        seed_vc_engine,
        project_id,
        job["id"],
        payload.model_dump(),
    )
    return job


@app.post("/api/v1/projects/{project_id}/tts", response_model=JobResponse, status_code=202)
def start_tts(
    project_id: str,
    payload: TtsRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    ensure_project(project_id)
    try:
        tts_engine.resolve_model(payload.model_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    prompt_artifact = database.get_project_artifact(project_id, payload.prompt_artifact_id or "")
    if not prompt_artifact or prompt_artifact["kind"] not in {"reference", "source"}:
        raise HTTPException(status_code=400, detail="prompt_artifact_id 必须指向当前项目的 reference 或 source 音频产物")
    if prompt_artifact.get("duration_ms") and prompt_artifact["duration_ms"] > 30000:
        raise HTTPException(status_code=400, detail="CosyVoice 参考音频不能超过 30 秒")
    prompt_path = storage.path_for_key(prompt_artifact["storage_key"])
    if not prompt_path.is_file():
        raise HTTPException(status_code=400, detail="TTS prompt 音频文件不存在")

    job = database.create_job(project_id, "tts", "cosyvoice")
    background_tasks.add_task(
        run_tts_job,
        database,
        storage,
        tts_engine,
        project_id,
        job["id"],
        payload.model_dump(),
    )
    return job


@app.post("/api/v1/projects/{project_id}/mix", response_model=JobResponse, status_code=202)
def start_mixing(
    project_id: str,
    payload: MixRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    ensure_project(project_id)
    vocal_artifact = database.get_project_artifact(project_id, payload.vocal_artifact_id)
    if not vocal_artifact or vocal_artifact["kind"] not in {"vocals", "converted_vocal", "tts"}:
        raise HTTPException(status_code=400, detail="vocal_artifact_id 必须指向当前项目的人声产物")
    instrumental_artifact = database.get_project_artifact(project_id, payload.instrumental_artifact_id)
    if not instrumental_artifact or instrumental_artifact["kind"] != "instrumental":
        raise HTTPException(status_code=400, detail="instrumental_artifact_id 必须指向当前项目的伴奏产物")
    job = database.create_job(project_id, "mixing", "audio-mixer")
    background_tasks.add_task(
        run_mixing_job,
        database,
        storage,
        audio_mixer,
        project_id,
        job["id"],
        payload.model_dump(),
    )
    return job


@app.post("/api/v1/projects/{project_id}/mix/preview", response_model=JobResponse, status_code=202)
def start_mix_preview(
    project_id: str,
    payload: MixPreviewRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    ensure_project(project_id)
    vocal_artifact = database.get_project_artifact(project_id, payload.vocal_artifact_id)
    if not vocal_artifact or vocal_artifact["kind"] not in {"vocals", "converted_vocal", "tts"}:
        raise HTTPException(status_code=400, detail="vocal_artifact_id 必须指向当前项目的人声产物")
    instrumental_artifact = database.get_project_artifact(project_id, payload.instrumental_artifact_id)
    if not instrumental_artifact or instrumental_artifact["kind"] != "instrumental":
        raise HTTPException(status_code=400, detail="instrumental_artifact_id 必须指向当前项目的伴奏产物")
    duration_ms = vocal_artifact.get("duration_ms")
    if duration_ms is not None and payload.segment_start_ms >= duration_ms:
        raise HTTPException(status_code=400, detail="试听起点超出人声文件时长")
    if duration_ms is not None and payload.segment_end_ms > duration_ms:
        raise HTTPException(status_code=400, detail="试听终点超出人声文件时长")

    job = database.create_job(project_id, "mixing", "audio-mixer-preview")
    background_tasks.add_task(
        run_mixing_job,
        database,
        storage,
        audio_mixer,
        project_id,
        job["id"],
        payload.model_dump(),
        artifact_kind="preview",
        segment_start_ms=payload.segment_start_ms,
        segment_end_ms=payload.segment_end_ms,
    )
    return job


@app.get("/api/v1/jobs/{job_id}", response_model=JobResponse)
def get_job(job_id: str) -> dict:
    job = database.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


@app.get("/api/v1/projects/{project_id}/artifacts")
def list_project_artifacts(project_id: str) -> dict:
    ensure_project(project_id)
    return {"items": [_with_download_url(item) for item in database.list_artifacts(project_id)]}


@app.get("/api/v1/artifacts/{artifact_id}/download")
def download_artifact(artifact_id: str) -> FileResponse:
    artifact = database.get_artifact(artifact_id)
    if not artifact:
        raise HTTPException(status_code=404, detail="Artifact not found")
    path = storage.path_for_key(artifact["storage_key"])
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Artifact file not found")
    return FileResponse(path, media_type=artifact["media_type"], filename=artifact["filename"])


def ensure_project(project_id: str) -> dict:
    project = database.get_project(project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


# Optional same-origin SPA static UI mount for packaged desktop mode (Tauri 2 sidecar)
_static_dir_env = os.getenv("SONG_VOICE_STATIC_DIR", "").strip()
if _static_dir_env:
    _static_dir = Path(_static_dir_env).expanduser().resolve()
    _static_index = _static_dir / "index.html"
    if _static_index.is_file():
        _assets_dir = _static_dir / "assets"
        if _assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="studio-assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        def serve_spa_frontend(full_path: str) -> FileResponse:
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not Found")
            candidate = (_static_dir / full_path).resolve()
            try:
                candidate.relative_to(_static_dir)
                if full_path and candidate.is_file():
                    return FileResponse(candidate)
            except ValueError:
                pass
            return FileResponse(_static_index)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=False)
