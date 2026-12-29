from __future__ import annotations

import asyncio
import logging
import shutil
import threading
from collections.abc import Callable
from typing import Any

from ..engines.separator.engine import AudioSeparatorEngine
from ..core.database import Database, utc_now
from .inference_process import cancel_event
from ..engines.rvc.realtime import close_idle_rvc_worker
from ..core.storage import Storage


class JobScheduler:
    """Single desktop GPU lane shared with both WebSocket engines."""

    def __init__(self, separator: AudioSeparatorEngine) -> None:
        self.separator = separator
        self._init_lanes()
        self._waiting: dict[str, asyncio.Task[bool]] = {}
        self._running: dict[str, tuple[str, threading.Event]] = {}
        self._state_lock = threading.Lock()
        self._expiry: asyncio.TimerHandle | None = None

    def _init_lanes(self) -> None:
        self.gpu = asyncio.Lock()
        self.cpu = asyncio.Semaphore(2)

    async def shutdown(self) -> None:
        await close_idle_rvc_worker()
        await self.release_separator()
        # Contended asyncio primitives stay bound to the previous ASGI event loop.
        self._init_lanes()

    async def release_separator(self) -> None:
        if self._expiry:
            self._expiry.cancel()
            self._expiry = None
        await asyncio.to_thread(self.separator.release_model)

    def _expire_separator(self) -> None:
        self._expiry = None
        asyncio.create_task(self.release_separator())

    def active_jobs(self) -> dict[str, str]:
        # File cleanup and project deletion run in FastAPI's worker threads.
        with self._state_lock:
            return {job_id: project_id for job_id, (project_id, _) in self._running.items()}

    def cancel(self, job_id: str) -> None:
        waiting = self._waiting.get(job_id)
        if waiting:
            waiting.cancel()
        with self._state_lock:
            running = self._running.get(job_id)
            if running:
                running[1].set()

    async def run(
        self, handler: Callable[..., None], database: Database, storage: Storage,
        engine: Any, job: dict, request_data: dict, **options: Any,
    ) -> None:
        job_id, project_id = job["id"], job["project_id"]
        cpu_only = job["type"] in {"mixing", "analysis", "slicing", "restoration"}
        lane = self.cpu if cpu_only else self.gpu
        # Cancel just the pending acquisition, without cancelling the HTTP request.
        self._waiting[job_id] = asyncio.create_task(lane.acquire())
        try:
            await self._waiting[job_id]
        except asyncio.CancelledError:
            if asyncio.current_task().cancelling():
                raise
            return
        finally:
            self._waiting.pop(job_id, None)

        cancel = threading.Event()
        with self._state_lock:
            self._running[job_id] = (project_id, cancel)
        token = cancel_event.set(cancel)
        try:
            current = await asyncio.to_thread(database.get_job, job_id)
            if not current or current["status"] != "queued":
                return
            if not cpu_only:
                await close_idle_rvc_worker()
                if engine is not self.separator:
                    await self.release_separator()
                elif self._expiry:
                    self._expiry.cancel()
                    self._expiry = None
            if not cancel.is_set():
                await asyncio.to_thread(
                    handler, database, storage, engine, project_id, job_id, request_data, **options
                )
        except Exception as exc:
            logging.getLogger(__name__).exception("Task %s failed", job_id)
            await asyncio.to_thread(
                database.update_job, job_id, status="failed", message="任务执行失败", error_code="WORKER_FAILED",
                error_message=str(exc), finished_at=utc_now(),
            )
        finally:
            with self._state_lock:
                self._running.pop(job_id, None)
            cancel_event.reset(token)
            if engine is self.separator and self._expiry is None:
                self._expiry = asyncio.get_running_loop().call_later(60, self._expire_separator)
            lane.release()
            await asyncio.to_thread(self._remove_unpublished, database, storage, job)

    @staticmethod
    def _remove_unpublished(database: Database, storage: Storage, job: dict) -> None:
        final = database.get_job(job["id"])
        if final and final["status"] not in {"failed", "cancelled"}:
            return
        folder = {"mixing": "mix", "voice_conversion": "conversion"}.get(job["type"], job["type"])
        if (job["engine"] or "").endswith("-preview"):
            folder = "preview"
        path = storage.path_for_key(f"projects/{job['project_id']}/{folder}/{job['id']}")
        if path.is_dir() and path.name == job["id"]:
            shutil.rmtree(path, ignore_errors=True)
