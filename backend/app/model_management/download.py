from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from fastapi import HTTPException

from ..core.paths import BACKEND_ROOT
from ..engines.seed_vc.engine import SeedVcEngine


class ModelDownloadManager:
    """Run model downloads in cancelable child processes and expose pollable state."""

    def __init__(self, downloaders: dict[str, Any] | SeedVcEngine) -> None:
        if isinstance(downloaders, dict):
            self.downloaders = dict(downloaders)
        else:
            self.downloaders = {"seedvc": downloaders}
        self._jobs: dict[str, dict[str, Any]] = {}
        self._procs: dict[str, subprocess.Popen[str]] = {}
        self._cancelled: set[str] = set()
        self._lock = threading.Lock()
        self._download_lock = threading.Lock()
        self._file_locks = {engine: threading.Lock() for engine in self.downloaders}

    @contextmanager
    def edit_files(self, engine: str) -> Iterator[None]:
        lock = self._file_locks[engine]
        if not lock.acquire(timeout=2):
            raise HTTPException(status_code=409, detail="该引擎正在更新模型文件，请稍后重试")
        try:
            yield
        finally:
            lock.release()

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
                "engine": engine,
                "status": "downloading",
                "progress": 0.0,
                "message": "正在准备下载模型...",
                "error": None,
                "started_at": _now(),
                "finished_at": None,
            }
            self._jobs[job_id] = job

        thread = threading.Thread(target=self._run, args=(job_id, model_id, engine), daemon=True)
        thread.start()
        return dict(job)

    def cancel(self, job_id: str) -> dict[str, Any] | None:
        proc: subprocess.Popen[str] | None = None
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            if job["status"] != "downloading":
                return dict(job)
            self._cancelled.add(job_id)
            job["status"] = "cancelled"
            job["message"] = "已取消下载"
            job["error"] = None
            job["finished_at"] = _now()
            proc = self._procs.get(job_id)
            snapshot = dict(job)

        if proc is not None:
            _terminate_process_tree(proc)
        return snapshot

    def cancel_by_model(self, model_id: str) -> dict[str, Any] | None:
        target_job_id: str | None = None
        with self._lock:
            for job in self._jobs.values():
                if job["model_id"] == model_id and job["status"] == "downloading":
                    target_job_id = job["id"]
                    break
        if not target_job_id:
            return None
        return self.cancel(target_job_id)

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return dict(job) if job else None

    def list(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(job) for job in self._jobs.values()]

    def _is_cancelled(self, job_id: str) -> bool:
        with self._lock:
            return job_id in self._cancelled

    def _run(self, job_id: str, model_id: str, engine: str) -> None:
        try:
            with self._download_lock, self._file_locks[engine]:
                if self._is_cancelled(job_id):
                    return
                self._update(job_id, message="正在连接下载源并下载模型文件...")
                if getattr(sys, "frozen", False):
                    self._run_in_thread(job_id, model_id, engine)
                else:
                    self._run_in_subprocess(job_id, model_id, engine)
        except Exception as exc:
            if self._is_cancelled(job_id):
                return
            self._update(
                job_id,
                status="error",
                message="模型下载失败",
                error=str(exc),
                finished_at=_now(),
            )
        finally:
            with self._lock:
                self._procs.pop(job_id, None)

    def _run_in_thread(self, job_id: str, model_id: str, engine: str) -> None:
        def progress(value: float) -> None:
            if not self._is_cancelled(job_id):
                self._update(job_id, progress=value, message="正在下载模型文件...")

        self.downloaders[engine].download_model(model_id, progress_callback=progress)
        if not self._is_cancelled(job_id):
            self._update(
                job_id,
                status="completed",
                progress=100.0,
                message="模型下载完成",
                finished_at=_now(),
            )

    def _run_in_subprocess(self, job_id: str, model_id: str, engine: str) -> None:
        env = dict(os.environ)
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        proc = subprocess.Popen(
            [sys.executable, "-m", "workers.model_download_worker", engine, model_id],
            cwd=str(BACKEND_ROOT),
            env=env,
            stdout=subprocess.PIPE,
            # Hub SDK progress bars go to stderr. Drain both streams together so
            # a full stderr pipe cannot stop the worker writing progress events.
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=creationflags,
        )
        with self._lock:
            if job_id in self._cancelled:
                _terminate_process_tree(proc)
                return
            self._procs[job_id] = proc

        last_error: str | None = None
        last_log = ""
        if proc.stdout is not None:
            for raw_line in proc.stdout:
                if self._is_cancelled(job_id):
                    _terminate_process_tree(proc)
                    return
                line = raw_line.strip()
                if line and not line.startswith(("PROGRESS:", "ERROR:", "DONE:")):
                    last_log = line[-1000:]
                if line.startswith("PROGRESS:"):
                    try:
                        payload = json.loads(line[len("PROGRESS:"):])
                        self._update(
                            job_id,
                            progress=float(payload.get("progress", 0.0)),
                            message=str(payload.get("message") or "正在下载模型文件..."),
                        )
                    except Exception:
                        pass
                elif line.startswith("ERROR:"):
                    try:
                        payload = json.loads(line[len("ERROR:"):])
                        last_error = str(payload.get("error") or "模型下载失败")
                    except Exception:
                        last_error = line[len("ERROR:"):]

        returncode = proc.wait()

        if self._is_cancelled(job_id):
            return
        if returncode == 0:
            self._update(
                job_id,
                status="completed",
                progress=100.0,
                message="模型下载完成",
                finished_at=_now(),
            )
            return

        detail = last_error or last_log or f"下载进程异常退出 (exit={returncode})"
        self._update(
            job_id,
            status="error",
            message="模型下载失败",
            error=detail,
            finished_at=_now(),
        )

    def _update(self, job_id: str, **changes: Any) -> None:
        with self._lock:
            if job_id in self._cancelled and changes.get("status") != "cancelled":
                return
            job = self._jobs.get(job_id)
            if job:
                job.update(changes)


def _terminate_process_tree(proc: subprocess.Popen[Any]) -> None:
    try:
        if proc.poll() is not None:
            return
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=3,
                check=False,
            )
        else:
            proc.terminate()
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()
