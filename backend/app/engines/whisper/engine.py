from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

from ...core.paths import WORKERS_ROOT
from ...core.settings import COSYVOICE_MODEL_ROOT, COSYVOICE_PYTHON, MODEL_ROOT
from ...jobs.inference_process import run_inference


def _model_path(variable: str, repo: str) -> Path:
    override = os.getenv(variable)
    if override:
        location = Path(override).expanduser().resolve()
        if location.exists():
            return location
        raise FileNotFoundError(f"{variable} 指定的模型不存在，请检查 {location}")
    root = MODEL_ROOT / "script" / repo.split("/")[-1]
    if (root / "model.safetensors").is_file() and (root / "config.json").is_file():
        return root
    if repo == "openai/whisper-small":
        for path in (root / "small.pt", Path.home() / ".cache/whisper/small.pt"):
            if path.is_file():
                return path
    cache = Path(os.getenv("HF_HOME", Path.home() / ".cache/huggingface")) / "hub"
    snapshots = Path(os.getenv("HF_HUB_CACHE", cache)) / ("models--" + repo.replace("/", "--")) / "snapshots"
    for path in sorted(snapshots.glob("*/model.safetensors"), reverse=True):
        if (path.parent / "config.json").is_file():
            return path.parent
    raise FileNotFoundError(f"缺少 {repo} 本地模型，请下载到 {root} 或设置 {variable}")


class ScriptEngine:
    """Use the CosyVoice interpreter by default, with no optional imports in FastAPI."""

    def _run(self, worker: str, request: dict) -> dict:
        python = Path(os.getenv("SONG_VOICE_SCRIPT_PYTHON", COSYVOICE_PYTHON)).expanduser().resolve()
        if not python.is_file():
            raise FileNotFoundError("请设置 SONG_VOICE_SCRIPT_PYTHON 并安装 backend/requirements-script.txt")
        with tempfile.TemporaryDirectory(prefix="song-voice-script-") as directory:
            path = Path(directory)
            payload = path / "request.json"
            payload.write_text(json.dumps(request, ensure_ascii=False), encoding="utf-8")
            environment = dict(
                os.environ, HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                PYTHONUTF8="1", TOKENIZERS_PARALLELISM="false",
            )
            result = run_inference(
                [str(python), "-B", str(WORKERS_ROOT / worker), str(payload)], cwd=path, env=environment,
            )
            if result.returncode:
                raise RuntimeError(f"本地模型运行失败，请检查 backend/requirements-script.txt。{result.stdout[-1500:]}")
            return json.loads((path / "result.json").read_text(encoding="utf-8"))

    def transcribe(self, audio: Path, language: str, speakers: int) -> dict:
        model = _model_path("SONG_VOICE_WHISPER_MODEL", "openai/whisper-small")
        embedding = COSYVOICE_MODEL_ROOT / "Fun-CosyVoice3-0.5B" / "campplus.onnx"
        if speakers > 1 and not embedding.is_file():
            embedding = next(COSYVOICE_MODEL_ROOT.rglob("campplus.onnx"), None)
            if not embedding:
                raise FileNotFoundError("多人识别需要 CosyVoice3 模型目录内的 campplus.onnx")
        return self._run("whisper_runner.py", {
            "model": str(model), "embedding": str(embedding), "audio": str(audio),
            "language": language, "speakers": speakers,
        })

    def translate(self, texts: list[str], target: str, polish: bool) -> list[str]:
        model = _model_path("SONG_VOICE_TRANSLATION_MODEL", "Qwen/Qwen2.5-1.5B-Instruct")
        result = self._run("script_translate_runner.py", {
            "model": str(model), "texts": texts, "target": target, "polish": polish,
        })
        return result["translations"]
