from __future__ import annotations

import json
import os
import sys
from typing import Any

# Prefer China Hugging Face mirror by default unless the user configured HF_ENDPOINT explicitly
os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

from .audio_separator_engine import AudioSeparatorEngine
from .rvc_engine import RvcEngine
from .seed_vc_engine import SeedVcEngine
from .settings import (
    COSYVOICE_MODEL_ROOT,
    COSYVOICE_PYTHON,
    COSYVOICE_SOURCE,
    RVC_BASE_MODEL_ROOT,
    RVC_MODEL_ROOT,
    RVC_PYTHON,
    SEED_VC_MODEL_ROOT,
    SEED_VC_PYTHON,
    SEED_VC_SOURCE,
    UVR5_MODEL_DIR,
)
from .tts_engine import CosyVoiceEngine


def _emit(kind: str, payload: dict[str, Any]) -> None:
    sys.stdout.write(f"{kind}:{json.dumps(payload, ensure_ascii=False)}\n")
    sys.stdout.flush()


def _build_engine(engine_name: str) -> Any:
    if engine_name == "seedvc":
        return SeedVcEngine(
            model_root=SEED_VC_MODEL_ROOT,
            source_dir=SEED_VC_SOURCE,
            python_executable=SEED_VC_PYTHON,
        )
    if engine_name == "rvc":
        return RvcEngine(
            model_root=RVC_MODEL_ROOT,
            base_model_root=RVC_BASE_MODEL_ROOT,
            python_executable=RVC_PYTHON,
        )
    if engine_name == "cosyvoice":
        return CosyVoiceEngine(
            model_root=COSYVOICE_MODEL_ROOT,
            source_dir=COSYVOICE_SOURCE,
            python_executable=COSYVOICE_PYTHON,
        )
    if engine_name == "uvr5":
        return AudioSeparatorEngine(UVR5_MODEL_DIR)
    raise ValueError(f"不支持的模型下载引擎: {engine_name}")


def main() -> int:
    if len(sys.argv) < 3:
        _emit("ERROR", {"error": "缺少 engine 或 model_id 参数"})
        return 2

    engine_name = sys.argv[1].strip()
    model_id = sys.argv[2].strip()
    try:
        engine = _build_engine(engine_name)
        _emit("PROGRESS", {"progress": 0.0, "message": "正在连接下载源..."})

        def on_progress(value: float) -> None:
            _emit("PROGRESS", {"progress": float(value), "message": "正在下载模型文件..."})

        engine.download_model(model_id, progress_callback=on_progress)
        _emit("DONE", {"progress": 100.0, "message": "模型下载完成"})
        return 0
    except Exception as exc:
        _emit("ERROR", {"error": str(exc)})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
