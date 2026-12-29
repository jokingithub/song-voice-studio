from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from ..core.settings import UVR5_MODEL_DIR
from ..engines.cosyvoice.engine import CosyVoiceEngine
from ..engines.rvc.engine import RvcEngine
from ..engines.seed_vc.engine import SeedVcEngine
from ..engines.separator.engine import AudioSeparatorEngine


@dataclass(frozen=True)
class ModelFile:
    slot: str
    path: Path
    label: str

    def describe(self) -> dict:
        size = self.path.stat().st_size if self.path.is_file() else 0
        return {
            "slot": self.slot,
            "filename": Path(self.slot).name,
            "label": self.label,
            "exists": size > 0,
            "size_bytes": size or None,
        }


@dataclass(frozen=True)
class BaseModelFiles:
    model_id: str
    engine: str
    name: str
    target_root: Path
    files: list[ModelFile]

    def describe(self) -> dict:
        files = [item.describe() for item in self.files]
        return {
            "model_id": self.model_id,
            "engine": self.engine,
            "name": self.name,
            "target_root": str(self.target_root),
            "files": files,
            "ready_count": sum(item["exists"] for item in files),
            "total_count": len(files),
        }

    def upload_target(self, slot: str, filename: str) -> Path:
        item = next((file for file in self.files if file.slot == slot), None)
        if not item:
            raise ValueError(f"无效的目标文件槽位：{slot}")
        expected = item.path.suffix.lower()
        uploaded = Path(filename).suffix.lower()
        if expected and uploaded and uploaded != expected and not {expected, uploaded} <= {".yml", ".yaml"}:
            raise ValueError(
                f"文件格式不匹配：槽位 {Path(slot).name} 需要 {expected} 文件，但上传了 {uploaded}"
            )
        return item.path


class ModelCatalog:
    """Provide installed models, downloadable options and their allowed file slots."""

    def __init__(self) -> None:
        self.separator = AudioSeparatorEngine(UVR5_MODEL_DIR)
        self.seed_vc = SeedVcEngine()
        self.rvc = RvcEngine()
        self.tts = CosyVoiceEngine()
        self.engines = {
            "uvr5": self.separator,
            "seedvc": self.seed_vc,
            "rvc": self.rvc,
            "cosyvoice": self.tts,
        }

    def installed(self, engine: str | None, status: str | None) -> list[dict]:
        if engine == "tts":
            engine = "cosyvoice"
        return [
            item
            for name, adapter in self.engines.items()
            if not engine or name == engine
            for item in adapter.list_models()
            if not status or item.get("status") == status
        ]

    def items(self) -> list[dict]:
        return [item for adapter in self.engines.values() for item in adapter.catalog_models()]

    def find(self, model_id: str) -> dict | None:
        return next((item for item in self.items() if item["id"] == model_id), None)

    def with_downloads(self, jobs: list[dict], engine: str | None, status: str | None) -> list[dict]:
        items = self.items()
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
        return items

    def base_files(self, model_id: str) -> BaseModelFiles:
        if model_id in self.separator.MODEL_DEFINITIONS:
            definition = self.separator.MODEL_DEFINITIONS[model_id]
            root = self.separator.model_dir
            files = [
                ModelFile(name, (root / name).resolve(), "模型权重" if name.endswith((".ckpt", ".onnx")) else "配置文件")
                for name in definition["files"]
            ]
            return BaseModelFiles(model_id, "uvr5", definition["name"], root, files)

        if model_id == self.rvc.BASE_MODEL_ID:
            definition = self.rvc.MODEL_DEFINITIONS[model_id]
            root = self.rvc.base_model_root
            files = [
                ModelFile(
                    name, (root / name).resolve(),
                    "特征提取模型 (HuBERT)" if "hubert" in name.lower() else "基频提取模型 (RMVPE)",
                )
                for name in definition["required_files"]
            ]
            return BaseModelFiles(model_id, "rvc", definition["name"], root, files)

        if model_id in self.seed_vc.MODEL_DEFINITIONS:
            definition = self.seed_vc.MODEL_DEFINITIONS[model_id]
            root = self.seed_vc.model_root
            checkpoint, config = self.seed_vc.find_model_files(definition)
            default_dir = self.seed_vc.checkpoint_root / "modelscope-seedvc" / "Seed-VC"
            checkpoint = checkpoint or default_dir / definition["checkpoint"]
            config = config or default_dir / definition["config"]
            files = [
                ModelFile(definition["checkpoint"], checkpoint.resolve(), "主权重 (.pth)"),
                ModelFile(definition["config"], config.resolve(), "配置文件 (.yml)"),
            ]
            files.extend(
                ModelFile(path, (root / path).resolve(), "推理依赖")
                for path in self.seed_vc.MODEL_LOCAL_REQUIREMENTS.get(model_id, ())
            )
            return BaseModelFiles(model_id, "seedvc", definition["name"], root, files)

        if model_id in self.tts.MODEL_DEFINITIONS:
            definition = self.tts.MODEL_DEFINITIONS[model_id]
            root = (self.tts.model_root / definition["directory"]).resolve()
            files = [
                ModelFile(path, (root / path).resolve(), "CosyVoice3 文件")
                for path in definition["required_files"]
            ]
            return BaseModelFiles(model_id, "cosyvoice", definition["name"], root, files)

        raise LookupError(f"未找到基础模型定义：{model_id}")
