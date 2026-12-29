from __future__ import annotations

import shutil
import subprocess


def query_gpu_telemetry() -> dict:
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
