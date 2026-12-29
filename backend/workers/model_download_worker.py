from __future__ import annotations

import json
import os
import sys
from typing import Any

# Prefer China Hugging Face mirror by default unless the user configured HF_ENDPOINT explicitly
os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

from app.core.settings import UVR5_MODEL_DIR
from app.engines.cosyvoice.engine import CosyVoiceEngine
from app.engines.rvc.engine import RvcEngine
from app.engines.seed_vc.engine import SeedVcEngine
from app.engines.separator.engine import AudioSeparatorEngine


def _emit(kind: str, payload: dict[str, Any]) -> None:
    sys.stdout.write(f"{kind}:{json.dumps(payload, ensure_ascii=False)}\n")
    sys.stdout.flush()


def _build_engine(engine_name: str) -> Any:
    if engine_name == "seedvc":
        return SeedVcEngine()
    if engine_name == "rvc":
        return RvcEngine()
    if engine_name == "cosyvoice":
        return CosyVoiceEngine()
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
