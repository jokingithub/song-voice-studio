from __future__ import annotations

import importlib.util
import hashlib
import logging
import os
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

from ...core.paths import WORKERS_ROOT
from ...jobs.inference_process import run_inference
from ...model_management.download_utils import download_with_fallback, staged_download
from ...core.settings import (
    RVC_BASE_MODEL_ROOT,
    RVC_MODEL_ROOT,
    RVC_PYTHON,
    ensure_bundled_tools_on_path,
)


class RvcUnavailable(RuntimeError):
    pass


class RvcModelNotFound(FileNotFoundError):
    pass


class RvcEngine:
    """Run RVC in a separate Python environment through rvc-python.

    RVC has a dependency set that conflicts with the main FastAPI and Seed-VC
    environments. The API process therefore only discovers model files and
    launches the short-lived runner in the configured RVC environment.
    """

    BASE_MODEL_ID = "rvc-base-assets"
    SUPPORTED_F0_METHODS = ("rmvpe", "crepe", "harvest", "pm")
    MODEL_DEFINITIONS = {
        BASE_MODEL_ID: {
            "name": "RVC 基础推理资源",
            "version": "Hubert + RMVPE",
            "sample_rate": None,
            "tasks": ["voice_conversion"],
            "required_files": ("hubert_base.pt", "rmvpe.pt"),
        }
    }
    MODEL_DOWNLOADS = {
        BASE_MODEL_ID: {
            "source": "huggingface",
            "repo_id": "Daswer123/RVC_Base",
            "size_bytes": 210_000_000,
            "local_dir": "base_model",
            "allow_patterns": ("hubert_base.pt", "rmvpe.pt", "rmvpe.onnx"),
            "fallback_source": "modelscope",
            "fallback_repo_id": "jaman21/rmvpe",
            "fallback_local_dir": "base_model",
            "fallback_allow_patterns": ("rmvpe.pt",),
            "fallback_size_bytes": 181_184_272,
        }
    }

    def __init__(
        self,
        model_root: Path = RVC_MODEL_ROOT,
        base_model_root: Path = RVC_BASE_MODEL_ROOT,
        python_executable: Path = RVC_PYTHON,
    ) -> None:
        self.model_root = model_root.resolve()
        self.base_model_root = base_model_root.resolve()
        self.python_executable = python_executable.resolve()
        self.runner_path = WORKERS_ROOT / "rvc_runner.py"
        self.model_root.mkdir(parents=True, exist_ok=True)
        self.base_model_root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._probe_lock = threading.Lock()
        self._runtime_probe: bool | None = None
        self._runtime_error: str | None = None
        self._realtime_gpu_probe: bool | None = None

    def reload_runtime(self, python_executable: Path | None = None) -> bool:
        with self._probe_lock:
            if python_executable is not None:
                self.python_executable = python_executable.resolve()
            self._runtime_probe = None
            self._runtime_error = None
            self._realtime_gpu_probe = None
        return self._runtime_available()

    def list_models(self) -> list[dict[str, Any]]:
        runtime_available = self._runtime_available()
        assets_available = self._base_assets_ready()
        items: list[dict[str, Any]] = []
        for record in self._model_records():
            model_path = record["model_path"]
            index_path = record["index_path"]
            status = "ready" if runtime_available and assets_available else "available"
            files = [model_path.relative_to(self.model_root).as_posix()]
            if index_path:
                files.append(index_path.relative_to(self.model_root).as_posix())
            items.append(
                {
                    "id": record["id"],
                    "engine": "rvc",
                    "name": record["name"],
                    "version": record["version"],
                    "status": status,
                    "tasks": ["voice_conversion"],
                    "sample_rate": record["sample_rate"],
                    "requires_reference_audio": False,
                    "size_bytes": sum(path.stat().st_size for path in (model_path, index_path) if path),
                    "files": files,
                    "index_model_id": record["index_id"],
                    "runtime_available": runtime_available,
                    "base_assets_available": assets_available,
                }
            )
        return items

    def catalog_models(self) -> list[dict[str, Any]]:
        installed = {item["id"]: item for item in self.list_models()}
        base_definition = self.MODEL_DEFINITIONS[self.BASE_MODEL_ID]
        base_download = self.MODEL_DOWNLOADS[self.BASE_MODEL_ID]
        base_ready = self._base_assets_ready()
        items: list[dict[str, Any]] = [
            {
                "id": self.BASE_MODEL_ID,
                "engine": "rvc",
                "name": base_definition["name"],
                "version": base_definition["version"],
                "status": "ready" if base_ready else "available",
                "tasks": list(base_definition["tasks"]),
                "sample_rate": base_definition["sample_rate"],
                "requires_reference_audio": False,
                "size_bytes": base_download["size_bytes"],
                "files": list(base_definition["required_files"]),
                "runtime_available": self._runtime_available(),
                "base_assets_available": base_ready,
                "downloadable": True,
                "download_source": base_download["source"],
                "download_sources": [base_download["source"], base_download["fallback_source"]],
                "download_fallback_source": base_download["fallback_source"],
                "download_size_bytes": base_download["size_bytes"],
            }
        ]
        items.extend(installed.values())
        for item in items[1:]:
            item["downloadable"] = False
            item["download_source"] = None
            item["download_sources"] = []
            item["download_fallback_source"] = None
            item["download_size_bytes"] = None
        return items

    def download_model(self, model_id: str, progress_callback: Any | None = None) -> dict[str, Any]:
        if model_id != self.BASE_MODEL_ID:
            raise FileNotFoundError(f"RVC 模型需要把 .pth 文件放入 {self.model_root}，当前没有配置自动下载源: {model_id}")

        download = self.MODEL_DOWNLOADS[model_id]
        primary_error: Exception | None = None
        try:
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
                progress_callback=progress_callback,
            )
        except Exception as exc:
            primary_error = exc

        fallback_errors: list[str] = []
        if progress_callback and (primary_error or not self._base_assets_ready()):
            progress_callback(50.0)
        if not self._find_asset("hubert_base.pt"):
            try:
                self._download_hubert_from_huggingface(download)
                if progress_callback:
                    progress_callback(75.0)
            except Exception as exc:
                fallback_errors.append(f"Hubert: {exc}")
        if not self._find_asset("rmvpe.pt"):
            try:
                self._download_rmvpe_from_modelscope(download)
                if progress_callback:
                    progress_callback(100.0)
            except Exception as exc:
                fallback_errors.append(f"RMVPE: {exc}")

        item = next((model for model in self.catalog_models() if model["id"] == model_id), None)
        if not item or item.get("status") != "ready":
            details = []
            if primary_error:
                details.append(f"主下载源失败: {primary_error}")
            details.extend(fallback_errors)
            detail_text = f"。{'；'.join(details)}" if details else ""
            raise RuntimeError(f"RVC 基础推理资源下载完成，但 Hubert 或 RMVPE 文件仍然缺失{detail_text}")
        return item

    def _download_hubert_from_huggingface(self, download: dict[str, Any]) -> None:
        try:
            from huggingface_hub import hf_hub_download
        except ImportError as exc:
            raise RuntimeError("Hugging Face Hub SDK is not installed in the backend environment") from exc

        temporary_root = self.base_model_root / ".hf_downloads" / self.BASE_MODEL_ID / "hubert"
        temporary_root.mkdir(parents=True, exist_ok=True)
        try:
            downloaded = hf_hub_download(
                repo_id=download["repo_id"],
                filename="hubert_base.pt",
                local_dir=str(temporary_root),
            )
            staged_download(downloaded, temporary_root).replace(self.base_model_root / "hubert_base.pt")
        finally:
            shutil.rmtree(temporary_root, ignore_errors=True)

    def _download_rmvpe_from_modelscope(self, download: dict[str, Any]) -> None:
        try:
            from modelscope import snapshot_download
        except ImportError as exc:
            raise RuntimeError("ModelScope SDK is not installed in the backend environment") from exc

        temporary_root = self.base_model_root / ".modelscope_downloads" / self.BASE_MODEL_ID
        temporary_root.mkdir(parents=True, exist_ok=True)
        try:
            snapshot_download(
                download["fallback_repo_id"],
                local_dir=str(temporary_root),
                allow_patterns=list(download["fallback_allow_patterns"]),
            )
            downloaded = next(temporary_root.rglob("rmvpe.pt"), None)
            if not downloaded or not downloaded.is_file():
                raise FileNotFoundError("ModelScope 仓库中没有找到 rmvpe.pt")
            staged_download(downloaded, temporary_root).replace(self.base_model_root / "rmvpe.pt")
        finally:
            shutil.rmtree(temporary_root, ignore_errors=True)

    def capabilities(self, gpu_available: bool | None = None) -> dict[str, Any]:
        runtime_available = self._runtime_available()
        assets_available = self._base_assets_ready()
        model_count = len(self._model_records())
        return {
            "available": bool(runtime_available and assets_available and model_count),
            "runtime_available": runtime_available,
            "runtime_error": self._runtime_error,
            "base_assets_available": assets_available,
            "model_count": model_count,
            "gpu_available": gpu_available,
            "gpu_required": False,
            "model_root": str(self.model_root),
            "base_model_root": str(self.base_model_root),
            "python_executable": str(self.python_executable),
            "runner_path": str(self.runner_path),
            "supported_f0_methods": list(self.SUPPORTED_F0_METHODS),
        }

    def realtime_capabilities(self) -> dict[str, Any]:
        runtime_available = self._runtime_available()
        assets_available = self._base_assets_ready()
        models = self._model_records()
        gpu_available = self._realtime_gpu_available() if runtime_available else False
        selected_model = models[0]["id"] if models else None
        reasons: list[str] = []
        if not runtime_available:
            reasons.append(self._runtime_error or "RVC Python 环境不可用")
        if not assets_available:
            reasons.append("RVC 基础推理资源缺失")
        if not models:
            reasons.append(f"没有找到 .pth 音色模型，请把模型放入 {self.model_root}")
        return {
            "available": bool(runtime_available and assets_available and models),
            "mode": "realtime" if runtime_available and assets_available and models else "unavailable",
            "model_id": selected_model,
            "model_count": len(models),
            "runtime_available": runtime_available,
            "base_assets_available": assets_available,
            "gpu_available": gpu_available,
            "gpu_required": False,
            "supported_sample_rates": [16000],
            "default_block_ms": 160,
            "default_crossfade_ms": 40,
            "default_context_ms": 800,
            "reason": "；".join(reasons) if reasons else None,
        }

    def _realtime_gpu_available(self) -> bool:
        with self._probe_lock:
            if self._realtime_gpu_probe is not None:
                return self._realtime_gpu_probe
            self._realtime_gpu_probe = self._probe_gpu()
            return self._realtime_gpu_probe

    def _probe_gpu(self) -> bool:
        try:
            result = subprocess.run(
                [
                    str(self.python_executable),
                    "-c",
                    "import torch; print('1' if torch.cuda.is_available() else '0')",
                ],
                cwd=str(self.model_root),
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
        except (OSError, subprocess.SubprocessError):
            available = False
        else:
            available = result.returncode == 0 and result.stdout.strip().splitlines()[-1:] == ["1"]
        return available

    def validate_request(
        self,
        model_id: str | None,
        index_model_id: str | None,
        f0_method: str | None,
    ) -> tuple[str, Path, Path | None, str]:
        if not self._runtime_available():
            detail = self._runtime_error or f"RVC Python 环境不可用: {self.python_executable}"
            raise RvcUnavailable(detail)
        if not self._base_assets_ready():
            raise RvcUnavailable(
                f"RVC 基础推理资源缺失，请先下载 Hubert 和 RMVPE 到 {self.base_model_root}"
            )
        normalized_f0 = self._normalize_f0_method(f0_method)
        return (*self.resolve_model(model_id, index_model_id), normalized_f0)

    def resolve_model(
        self,
        model_id: str | None,
        index_model_id: str | None = None,
    ) -> tuple[str, Path, Path | None]:
        records = self._model_records()
        if not records:
            raise RvcModelNotFound(
                f"没有找到 RVC 音色模型，请把 .pth 文件放入 {self.model_root}"
            )

        requested = (model_id or "").strip()
        if requested:
            normalized = requested.lower()
            matches = [record for record in records if normalized == record["id"].lower()] or [
                record
                for record in records
                if normalized
                in {
                    record["name"].lower(),
                    record["model_path"].name.lower(),
                    record["model_path"].stem.lower(),
                }
            ]
            if not matches:
                candidate = Path(requested).expanduser()
                if candidate.suffix.lower() == ".pth" and candidate.is_file():
                    candidate = candidate.resolve()
                    if not candidate.is_relative_to(self.model_root):
                        raise RvcModelNotFound("RVC 模型路径必须位于配置的模型目录中")
                    matches = [record for record in records if record["model_path"] == candidate]
            if len(matches) != 1:
                raise RvcModelNotFound(f"RVC 音色模型不存在或名称不唯一: {model_id}")
            selected = matches[0]
        elif len(records) == 1:
            selected = records[0]
        else:
            raise RvcModelNotFound("检测到多个 RVC 音色模型，请明确传入 voice_model_id")

        index_path = selected["index_path"]
        if index_model_id:
            index_path = self._resolve_index(index_model_id, index_path)
        return selected["id"], selected["model_path"], index_path

    def delete_model(self, model_id: str) -> None:
        _, model_path, index_path = self.resolve_model(model_id)
        if not model_path.is_relative_to(self.model_root) or model_path.is_relative_to(self.base_model_root):
            raise ValueError("目标模型不在允许删除的 RVC 目录中")
        # An index discovered by directory fallback may be shared by other voices.
        folder = model_path.parent
        other_weights = any(path.resolve() != model_path for path in folder.glob("*.pth"))
        model_path.unlink()
        if index_path and not other_weights and index_path.parent == folder:
            index_path.unlink(missing_ok=True)
        if folder != self.model_root and not any(folder.iterdir()):
            folder.rmdir()

    def convert(
        self,
        source_path: Path,
        output_dir: Path,
        *,
        model_id: str | None,
        index_model_id: str | None,
        f0_method: str | None,
        pitch_shift: int,
        index_rate: float,
        protect: float,
    ) -> Path:
        if not source_path.is_file():
            raise FileNotFoundError(f"RVC 输入人声不存在: {source_path}")
        selected_id, model_path, index_path, normalized_f0 = self.validate_request(
            model_id,
            index_model_id,
            f0_method,
        )
        if not self.runner_path.is_file():
            raise RvcUnavailable(f"RVC runner 不存在: {self.runner_path}")

        output_dir.mkdir(parents=True, exist_ok=True)
        output_path = output_dir / "converted_vocal.wav"
        assets = self.MODEL_DEFINITIONS[self.BASE_MODEL_ID]["required_files"]
        base_dir = self.base_model_root if all((self.base_model_root / name).is_file() for name in assets) else self.model_root
        command = [
            str(self.python_executable),
            str(self.runner_path),
            "--source",
            str(source_path),
            "--output",
            str(output_path),
            "--model",
            str(model_path),
            "--f0-method",
            normalized_f0,
            "--pitch-shift",
            str(pitch_shift),
            "--index-rate",
            str(index_rate),
            "--protect",
            str(protect),
            "--device",
            os.getenv("SONG_VOICE_RVC_DEVICE", "auto"),
            "--base-model-root",
            str(base_dir),
        ]
        if index_path and index_rate > 0:
            command.extend(["--index", str(index_path)])

        environment = os.environ.copy()
        ensure_bundled_tools_on_path()
        environment["PYTHONUNBUFFERED"] = "1"
        environment["RVC_MODEL_ROOT"] = str(self.model_root)
        environment["RVC_BASE_MODEL_ROOT"] = str(self.base_model_root)

        logging.getLogger(__name__).info(
            "Starting RVC conversion model=%s f0_method=%s index=%s",
            selected_id,
            normalized_f0,
            index_path,
        )
        with self._lock:
            result = run_inference(command, cwd=self.runner_path.parent, env=environment)
        if result.returncode != 0:
            details = (result.stderr or result.stdout or "RVC inference failed").strip()
            raise RuntimeError(f"RVC 推理失败（{selected_id}）: {details[-4000:]}")
        if not output_path.is_file() or output_path.stat().st_size == 0:
            details = (result.stdout or "").strip()
            raise RuntimeError(f"RVC 没有生成输出文件。{details[-1000:]}")
        return output_path

    def _model_records(self) -> list[dict[str, Any]]:
        paths = []
        for model_path in self.model_root.rglob("*.pth"):
            relative_parts = model_path.relative_to(self.model_root).parts
            if any(part.startswith(".") or part.lower() == "base_model" for part in relative_parts):
                continue
            paths.append(model_path.resolve())

        records: list[dict[str, Any]] = []
        used_ids: set[str] = set()
        for model_path in sorted(paths):
            relative_stem = model_path.relative_to(self.model_root).with_suffix("").as_posix()
            model_id = relative_stem.replace("/", "__")
            if model_id in used_ids:
                suffix = hashlib.sha1(relative_stem.encode("utf-8")).hexdigest()[:8]
                model_id = f"{model_path.stem}__{suffix}"
            used_ids.add(model_id)
            index_path = self._find_adjacent_index(model_path)
            records.append(
                {
                    "id": model_id,
                    "name": model_path.stem,
                    "version": "RVC",
                    "sample_rate": None,
                    "model_path": model_path,
                    "index_path": index_path,
                    "index_id": index_path.relative_to(self.model_root).as_posix() if index_path else None,
                }
            )
        return records

    @staticmethod
    def _find_adjacent_index(model_path: Path) -> Path | None:
        exact = model_path.with_suffix(".index")
        if exact.is_file():
            return exact.resolve()
        candidates = sorted(model_path.parent.glob("*.index"))
        return candidates[0].resolve() if len(candidates) == 1 else None

    def _resolve_index(self, index_model_id: str, adjacent: Path | None = None) -> Path:
        normalized = index_model_id.strip().lower()
        # Older clients send just the basename. Prefer the selected voice's index.
        if adjacent and normalized in {adjacent.stem.lower(), adjacent.name.lower()}:
            return adjacent
        matches = []
        for candidate in self.model_root.rglob("*.index"):
            relative = candidate.relative_to(self.model_root)
            if any(part.startswith(".") for part in relative.parts):
                continue
            if normalized == relative.as_posix().lower():
                return candidate.resolve()
            legacy_id = relative.with_suffix("").as_posix().replace("/", "__")
            if normalized in {legacy_id.lower(), candidate.name.lower(), candidate.stem.lower()}:
                matches.append(candidate.resolve())
        if len(matches) == 1:
            return matches[0]
        if matches:
            raise RvcModelNotFound("索引名称不唯一，请使用模型列表中的 index_model_id")
        raise RvcModelNotFound(f"RVC index 文件不存在: {index_model_id}")

    def _base_assets_ready(self) -> bool:
        return bool(self._find_asset("hubert_base.pt") and self._find_asset("rmvpe.pt"))

    def _find_asset(self, filename: str) -> Path | None:
        candidates = (
            self.base_model_root / filename,
            self.model_root / filename,
            self.model_root / "base_model" / filename,
        )
        for candidate in candidates:
            if candidate.is_file():
                return candidate.resolve()
        return None

    def _runtime_available(self) -> bool:
        with self._probe_lock:
            return self._probe_runtime()

    def _probe_runtime(self) -> bool:
        if self._runtime_probe is not None:
            return self._runtime_probe
        if not self.python_executable.is_file() or not self.runner_path.is_file():
            self._runtime_probe = False
            self._runtime_error = f"RVC Python 或 runner 不存在: {self.python_executable}"
            return False
        if self.python_executable == Path(sys.executable).resolve() and importlib.util.find_spec("rvc_python"):
            self._runtime_probe = True
            return True
        try:
            result = subprocess.run(
                [str(self.python_executable), "-c", "import rvc_python"],
                capture_output=True,
                text=True,
                timeout=8,
                check=False,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            self._runtime_probe = False
            self._runtime_error = str(exc)
            return False
        self._runtime_probe = result.returncode == 0
        if not self._runtime_probe:
            detail = (result.stderr or result.stdout or "rvc-python 未安装").strip()
            if "No module named 'rvc_python'" in detail:
                detail = "rvc-python 未安装"
            self._runtime_error = detail[-1000:]
        return self._runtime_probe

    def _normalize_f0_method(self, f0_method: str | None) -> str:
        normalized = (f0_method or "rmvpe").strip().lower()
        if normalized == "fcpe":
            raise RvcUnavailable("当前 RVC 运行器暂不支持 FCPE，请选择 RMVPE、CREPE 或 Harvest")
        if normalized not in self.SUPPORTED_F0_METHODS:
            raise RvcUnavailable(
                f"不支持的 RVC F0 算法: {f0_method}。可选值为 {', '.join(self.SUPPORTED_F0_METHODS)}"
            )
        return normalized
