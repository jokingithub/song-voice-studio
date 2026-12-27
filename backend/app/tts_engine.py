from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path
from typing import Any

from .model_download_utils import download_with_fallback
from .settings import COSYVOICE_MODEL_ROOT, COSYVOICE_PYTHON, COSYVOICE_SOURCE, DEFAULT_COSYVOICE_MODEL, RUNTIME_ROOT


class TtsUnavailable(RuntimeError):
    pass


class CosyVoiceEngine:
    """Adapter for the local CosyVoice3 model.

    CosyVoice is run in its own Python process because the existing backend and
    Seed-VC use a different dependency set. The process boundary also releases
    the model memory after a job and keeps optional TTS dependencies out of the
    API process.
    """

    MODEL_DEFINITIONS = {
        DEFAULT_COSYVOICE_MODEL: {
            "directory": "Fun-CosyVoice3-0.5B",
            "name": "CosyVoice3 Fun 0.5B",
            "version": "Fun-CosyVoice3-0.5B",
            "sample_rate": 24000,
            "tasks": ["tts", "voice_cloning", "dubbing"],
            "required_files": (
                "configuration.json",
                "cosyvoice3.yaml",
                "campplus.onnx",
                "flow.pt",
                "hift.pt",
                "llm.pt",
                "speech_tokenizer_v3.onnx",
                "CosyVoice-BlankEN/model.safetensors",
            ),
        },
    }
    MODEL_DOWNLOADS = {
        DEFAULT_COSYVOICE_MODEL: {
            "source": "modelscope",
            "fallback_source": "huggingface",
            "repo_id": "FunAudioLLM/Fun-CosyVoice3-0.5B-2512",
            "size_bytes": 5_427_029_150,
            "local_dir": "Fun-CosyVoice3-0.5B",
            "allow_patterns": (
                "configuration.json",
                "cosyvoice3.yaml",
                "campplus.onnx",
                "flow.pt",
                "hift.pt",
                "llm.pt",
                "speech_tokenizer_v3.onnx",
                "CosyVoice-BlankEN/config.json",
                "CosyVoice-BlankEN/generation_config.json",
                "CosyVoice-BlankEN/merges.txt",
                "CosyVoice-BlankEN/model.safetensors",
                "CosyVoice-BlankEN/tokenizer_config.json",
                "CosyVoice-BlankEN/vocab.json",
            ),
            "fallback_steps": (
                {
                    "repo_id": "FunAudioLLM/Fun-CosyVoice3-0.5B-2512",
                    "local_dir": "Fun-CosyVoice3-0.5B",
                    "allow_patterns": (
                        "configuration.json",
                        "cosyvoice3.yaml",
                        "campplus.onnx",
                        "flow.pt",
                        "hift.pt",
                        "llm.pt",
                        "speech_tokenizer_v3.onnx",
                        "CosyVoice-BlankEN/config.json",
                        "CosyVoice-BlankEN/generation_config.json",
                        "CosyVoice-BlankEN/merges.txt",
                        "CosyVoice-BlankEN/model.safetensors",
                        "CosyVoice-BlankEN/tokenizer_config.json",
                        "CosyVoice-BlankEN/vocab.json",
                    ),
                },
            ),
        },
    }

    def __init__(
        self,
        model_root: Path = COSYVOICE_MODEL_ROOT,
        source_dir: Path = COSYVOICE_SOURCE,
        python_executable: Path = COSYVOICE_PYTHON,
    ) -> None:
        self.model_root = model_root.resolve()
        self.source_dir = source_dir.resolve()
        self.python_executable = python_executable.resolve()
        self.runner_path = (Path(__file__).resolve().parents[1] / "cosyvoice_tts_runner.py").resolve()
        self._lock = threading.Lock()

    def list_models(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        for model_id, definition in self.MODEL_DEFINITIONS.items():
            model_dir = self._find_model_dir(definition)
            if not model_dir:
                continue
            required = self._required_files(model_dir, definition)
            ready = all(path.is_file() for path in required)
            status = "ready" if ready and self._runtime_available() else "error"
            size_bytes = sum(path.stat().st_size for path in required if path.is_file())
            items.append(
                {
                    "id": model_id,
                    "engine": "cosyvoice",
                    "name": definition["name"],
                    "version": definition["version"],
                    "status": status,
                    "tasks": list(definition["tasks"]),
                    "sample_rate": definition["sample_rate"],
                    "requires_reference_audio": True,
                    "size_bytes": size_bytes or None,
                    "files": [path.relative_to(model_dir).as_posix() for path in required],
                    "realtime_capable": False,
                    "source_available": self.source_dir.joinpath("cosyvoice", "cli", "cosyvoice.py").is_file(),
                    "python_available": self.python_executable.is_file(),
                }
            )
        return items

    def catalog_models(self) -> list[dict[str, Any]]:
        installed = {item["id"]: item for item in self.list_models()}
        items: list[dict[str, Any]] = []
        for model_id, definition in self.MODEL_DEFINITIONS.items():
            download = self.MODEL_DOWNLOADS.get(model_id)
            item = dict(installed.get(model_id, {}))
            if not item:
                item = {
                    "id": model_id,
                    "engine": "cosyvoice",
                    "name": definition["name"],
                    "version": definition["version"],
                    "status": "available",
                    "tasks": list(definition["tasks"]),
                    "sample_rate": definition["sample_rate"],
                    "requires_reference_audio": True,
                    "size_bytes": download["size_bytes"] if download else None,
                    "files": list(definition["required_files"]),
                    "realtime_capable": False,
                    "source_available": self.source_dir.joinpath("cosyvoice", "cli", "cosyvoice.py").is_file(),
                    "python_available": self.python_executable.is_file(),
                }
            item["downloadable"] = bool(download)
            item["download_source"] = download["source"] if download else None
            item["download_sources"] = (
                [download["source"], download["fallback_source"]]
                if download and download.get("fallback_source")
                else [download["source"]]
                if download
                else []
            )
            item["download_fallback_source"] = download.get("fallback_source") if download else None
            item["download_size_bytes"] = download["size_bytes"] if download else None
            items.append(item)
        return items

    def download_model(self, model_id: str, progress_callback: Any | None = None) -> dict[str, Any]:
        download = self.MODEL_DOWNLOADS.get(model_id)
        if not download:
            raise FileNotFoundError(f"CosyVoice model has no configured download source: {model_id}")
        download_with_fallback(
            model_root=self.model_root,
            primary_source=download["source"],
            primary_steps=(
                {
                    "repo_id": download["repo_id"],
                    "local_dir": download["local_dir"],
                    "allow_patterns": download["allow_patterns"],
                },
            ),
            fallback_source=download.get("fallback_source"),
            fallback_steps=download.get("fallback_steps", ()),
            progress_callback=progress_callback,
        )
        item = next((model for model in self.catalog_models() if model["id"] == model_id), None)
        if not item or item.get("status") != "ready":
            raise RuntimeError(f"CosyVoice model download completed but required files are still missing: {model_id}")
        return item

    def capabilities(self, gpu_available: bool | None = None) -> dict[str, Any]:
        model_id = next(iter(self.MODEL_DEFINITIONS))
        definition = self.MODEL_DEFINITIONS[model_id]
        model_dir = self._find_model_dir(definition)
        model_available = bool(model_dir and all(path.is_file() for path in self._required_files(model_dir, definition)))
        source_available = self.source_dir.joinpath("cosyvoice", "cli", "cosyvoice.py").is_file()
        python_available = self.python_executable.is_file()
        runner_available = self.runner_path.is_file()
        return {
            "available": model_available and source_available and python_available and runner_available,
            "model_id": model_id if model_available else None,
            "model_available": model_available,
            "source_available": source_available,
            "python_available": python_available,
            "runner_available": runner_available,
            "gpu_available": gpu_available,
            "gpu_required": False,
            "sample_rate": definition["sample_rate"],
            "tasks": list(definition["tasks"]),
            "model_root": str(self.model_root),
            "source_dir": str(self.source_dir),
            "python_executable": str(self.python_executable),
        }

    def resolve_model(self, model_id: str | None) -> tuple[str, Path, dict[str, Any]]:
        normalized = (model_id or DEFAULT_COSYVOICE_MODEL).strip().lower()
        aliases = {
            "cosyvoice3": DEFAULT_COSYVOICE_MODEL,
            "cosyvoice3-0.5b": DEFAULT_COSYVOICE_MODEL,
            "fun-cosyvoice3-0.5b": DEFAULT_COSYVOICE_MODEL,
            DEFAULT_COSYVOICE_MODEL: DEFAULT_COSYVOICE_MODEL,
        }
        selected_id = aliases.get(normalized)
        if selected_id is None:
            raise FileNotFoundError(f"CosyVoice model not found: {model_id}")
        definition = self.MODEL_DEFINITIONS[selected_id]
        model_dir = self._find_model_dir(definition)
        if not model_dir or not all(path.is_file() for path in self._required_files(model_dir, definition)):
            raise FileNotFoundError(f"CosyVoice model is not available: {selected_id}")
        return selected_id, model_dir, definition

    def synthesize(
        self,
        *,
        text: str,
        output_dir: Path,
        model_id: str | None,
        mode: str,
        prompt_audio: Path | None,
        prompt_text: str | None,
        instruction: str | None,
        speed: float,
        seed: int | None,
        fp16: bool,
        text_frontend: bool,
    ) -> Path:
        if not text.strip():
            raise ValueError("TTS text cannot be empty")
        if not self.source_dir.joinpath("cosyvoice", "cli", "cosyvoice.py").is_file():
            raise TtsUnavailable(f"CosyVoice source directory is missing: {self.source_dir}")
        if not self.python_executable.is_file():
            raise TtsUnavailable(f"CosyVoice Python executable not found: {self.python_executable}")
        if not self.runner_path.is_file():
            raise TtsUnavailable(f"CosyVoice runner not found: {self.runner_path}")
        selected_id, model_dir, _ = self.resolve_model(model_id)
        if mode not in {"zero_shot", "cross_lingual", "instruct"}:
            raise ValueError(f"Unsupported CosyVoice mode: {mode}")
        if prompt_audio is not None and not prompt_audio.is_file():
            raise FileNotFoundError(f"TTS prompt audio not found: {prompt_audio}")

        output_dir.mkdir(parents=True, exist_ok=True)
        request_fd, request_name = tempfile.mkstemp(prefix="tts_request_", suffix=".json", dir=output_dir)
        os.close(request_fd)
        request_path = Path(request_name)
        output_path = output_dir / "tts.wav"
        request = {
            "source_dir": str(self.source_dir),
            "model_dir": str(model_dir),
            "text": text,
            "mode": mode,
            "prompt_audio": str(prompt_audio.resolve()) if prompt_audio else None,
            "prompt_text": prompt_text,
            "instruction": instruction,
            "speed": speed,
            "seed": seed,
            "fp16": fp16,
            "text_frontend": text_frontend,
            "output": str(output_path),
        }
        request_path.write_text(json.dumps(request, ensure_ascii=False), encoding="utf-8")
        environment = os.environ.copy()
        environment["PYTHONUNBUFFERED"] = "1"
        environment["PYTHONPATH"] = os.pathsep.join(
            [str(self.source_dir), str(self.source_dir / "third_party" / "Matcha-TTS"), environment.get("PYTHONPATH", "")]
        ).rstrip(os.pathsep)
        self._ensure_ffmpeg(environment)
        command = [str(self.python_executable), str(self.runner_path), "--request", str(request_path)]
        try:
            with self._lock:
                result = subprocess.run(
                    command,
                    cwd=self.source_dir,
                    env=environment,
                    capture_output=True,
                    text=True,
                    errors="replace",
                )
        finally:
            request_path.unlink(missing_ok=True)
        if result.returncode != 0:
            details = (result.stderr or result.stdout or "CosyVoice inference failed").strip()
            raise RuntimeError(f"CosyVoice inference failed for {selected_id}: {details[-4000:]}")
        if not output_path.is_file() or output_path.stat().st_size == 0:
            details = (result.stdout or "").strip()
            raise RuntimeError(f"CosyVoice did not produce an output file. {details[-1000:]}")
        return output_path

    def _find_model_dir(self, definition: dict[str, Any]) -> Path | None:
        direct = self.model_root / definition["directory"]
        if (direct / "cosyvoice3.yaml").is_file():
            return direct
        if (self.model_root / "cosyvoice3.yaml").is_file():
            return self.model_root
        if not self.model_root.is_dir():
            return None
        for config in self.model_root.rglob("cosyvoice3.yaml"):
            if config.parent.name == definition["directory"]:
                return config.parent
        return None

    @staticmethod
    def _required_files(model_dir: Path, definition: dict[str, Any]) -> list[Path]:
        return [model_dir / relative for relative in definition["required_files"]]

    def _runtime_available(self) -> bool:
        return (
            self.source_dir.joinpath("cosyvoice", "cli", "cosyvoice.py").is_file()
            and self.python_executable.is_file()
            and self.runner_path.is_file()
        )

    @staticmethod
    def _ensure_ffmpeg(environment: dict[str, str]) -> None:
        if shutil.which("ffmpeg", path=environment.get("PATH")):
            return
        try:
            import imageio_ffmpeg

            ffmpeg_path = Path(imageio_ffmpeg.get_ffmpeg_exe()).resolve()
        except Exception:
            return
        bundled_dir = RUNTIME_ROOT / "tools"
        bundled_dir.mkdir(parents=True, exist_ok=True)
        bundled_ffmpeg = bundled_dir / "ffmpeg.exe"
        if not bundled_ffmpeg.exists() or bundled_ffmpeg.stat().st_size != ffmpeg_path.stat().st_size:
            shutil.copy2(ffmpeg_path, bundled_ffmpeg)
        environment["PATH"] = f"{bundled_dir}{os.pathsep}{environment.get('PATH', '')}"
