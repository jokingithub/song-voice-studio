from __future__ import annotations

import importlib.util
import shutil

from fastapi import APIRouter

from ..core.hardware import query_gpu_telemetry
from ..core.settings import DESKTOP_PACKAGED, LOG_DIR, MODEL_ROOT, RUNTIME_ROOT, find_ffmpeg_path
from ..dependencies import ResourcesDep

router = APIRouter()


@router.get("/health")
def get_health() -> dict:
    return {
        "status": "ok",
        "version": "0.1.0",
        "desktop_packaged": DESKTOP_PACKAGED,
    }


@router.get("/system")
def get_system_runtime(resources: ResourcesDep) -> dict:
    gpu = query_gpu_telemetry()

    disk_free_gb = None
    try:
        disk_free_gb = round(shutil.disk_usage(RUNTIME_ROOT).free / (1024**3), 1)
    except Exception:
        pass

    realtime = resources.models.seed_vc.realtime_capabilities(gpu_available=resources.models.seed_vc.device_available())
    seed_ready = bool(
        resources.models.seed_vc.python_executable.is_file() and resources.models.seed_vc.runner_path.is_file()
        and (resources.models.seed_vc.source_dir / "inference.py").is_file()
        and any(model["id"] != "seedvc-realtime" for model in resources.models.seed_vc.list_models())
    )
    separation_ready = bool(resources.models.separator.list_models() and importlib.util.find_spec("audio_separator"))
    tts = resources.models.tts.capabilities(gpu_available=bool(gpu["available"]))
    rvc = resources.models.rvc.capabilities(gpu_available=bool(gpu["available"]))
    rvc_realtime = resources.models.rvc.realtime_capabilities()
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
            "uvr5_separation": separation_ready,
            "seedvc_conversion": seed_ready,
            "seedvc_preview": seed_ready,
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
