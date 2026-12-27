from __future__ import annotations

import threading
import uuid
from datetime import datetime, timezone
from typing import Any

from .seed_vc_engine import SeedVcEngine


class ModelDownloadManager:
    """Run model downloads outside the request thread and expose pollable state."""

    def __init__(self, downloaders: dict[str, Any] | SeedVcEngine) -> None:
        if isinstance(downloaders, dict):
            self.downloaders = dict(downloaders)
        else:
            self.downloaders = {"seedvc": downloaders}
        self._jobs: dict[str, dict[str, Any]] = {}
        self._lock = threading.Lock()
        self._download_lock = threading.Lock()

    def start(self, model_id: str, engine: str = "seedvc") -> dict[str, Any]:
        if engine not in self.downloaders:
            raise ValueError(f"没有配置模型下载器: {engine}")
        with self._lock:
            for job in self._jobs.values():
                if job["model_id"] == model_id and job["status"] == "downloading":
                    return dict(job)
            job_id = uuid.uuid4().hex
            job = {
                "id": job_id,
                "model_id": model_id,
                "status": "downloading",
                "progress": 0.0,
                "message": "正在准备从魔搭下载模型",
                "error": None,
                "started_at": _now(),
                "finished_at": None,
            }
            self._jobs[job_id] = job

        thread = threading.Thread(target=self._run, args=(job_id, model_id, engine), daemon=True)
        thread.start()
        return dict(job)

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return dict(job) if job else None

    def list(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(job) for job in self._jobs.values()]

    def _run(self, job_id: str, model_id: str, engine: str) -> None:
        try:
            with self._download_lock:
                self._update(job_id, message="正在下载模型文件")

                def progress(value: float) -> None:
                    self._update(job_id, progress=value, message="正在下载模型文件")

                self.downloaders[engine].download_model(model_id, progress_callback=progress)
            self._update(
                job_id,
                status="completed",
                progress=100.0,
                message="模型下载完成",
                finished_at=_now(),
            )
        except Exception as exc:
            self._update(
                job_id,
                status="error",
                message="模型下载失败",
                error=str(exc),
                finished_at=_now(),
            )

    def _update(self, job_id: str, **changes: Any) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job:
                job.update(changes)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()
