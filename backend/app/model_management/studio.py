"""Pinned inference assets for local multitrack separation and bandwidth extension."""
from __future__ import annotations

import os
import tempfile
import threading
import urllib.request
from pathlib import Path

from ..core.settings import MODEL_ROOT, UVR5_MODEL_DIR
from ..core.storage import Storage
from ..jobs.inference_process import cancel_event


_VOICEFIXER = "stellars/voicefixer-onnx/resolve/f4418fa90b1228e9173fd874f3b0eb386dcd3b38"
_ASSETS = {
    "analysis.onnx": (_VOICEFIXER, "6b88a3fd7741355d22d81191f1baed9c7d640a393c72446bc11fe0ce496d8e55"),
    "vocoder.onnx": (_VOICEFIXER, "30f47b18cd072da2eda74759f957577be72134f8aa8a9f2d7b5c3b8dbe9d68b0"),
    "955717e8.safetensors": (
        "adefossez/HTDemucs/resolve/cbc8a9b1a87023b7fd74e7b3412e6321c0eab003",
        "d9fa14133cfcc034a6758923bb3a8ca9f8dfd0b582134643bbf83f72c17576dd",
    ),
    "UVR_MDXNET_KARA_2.onnx": (
        "LeeAeron/uvr_mdx-net/resolve/aec129801d2f6d8c44e27d1524991dddfb0988ab",
        "bf32e15105a09c0f7dddd2b67346146334d6f3ecb399ed7638eba2ab07cbf5f4",
    ),
}
_locks = {name: threading.Lock() for name in _ASSETS}


def studio_asset(filename: str) -> Path:
    repo, checksum = _ASSETS[filename]
    target = MODEL_ROOT / "studio" / filename
    with _locks[filename]:
        candidates = [target, UVR5_MODEL_DIR / filename]
        if filename.endswith(".safetensors"):
            for cache in (UVR5_MODEL_DIR / "hf_cache", Path.home() / ".cache/huggingface/hub"):
                candidates.extend(cache.glob(f"models--adefossez--HTDemucs/snapshots/*/{filename}"))
        for path in candidates:
            if path.is_file() and Storage.sha256(path) == checksum:
                return path
        if os.getenv("HF_HUB_OFFLINE", "").lower() in {"1", "true", "yes"}:
            raise FileNotFoundError(f"离线模式需要校验通过的 {target}")
        target.parent.mkdir(parents=True, exist_ok=True)
        cancelled = cancel_event.get()
        with tempfile.TemporaryDirectory(dir=target.parent) as stage:
            pending = Path(stage) / filename
            try:
                with urllib.request.urlopen(f"https://huggingface.co/{repo}/{filename}", timeout=60) as src:
                    with pending.open("wb") as dst:
                        while block := src.read(1024 * 1024):
                            if cancelled and cancelled.is_set():
                                raise InterruptedError("任务已取消")
                            dst.write(block)
            except InterruptedError:
                raise
            except OSError as exc:
                raise RuntimeError(f"首次加载 {filename} 失败，请检查网络或手动放入 {target.parent}") from exc
            if Storage.sha256(pending) != checksum:
                raise ValueError(f"{filename} 校验失败，请重新下载")
            pending.replace(target)
    return target
