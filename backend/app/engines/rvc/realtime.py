from __future__ import annotations

import asyncio
import os
from pathlib import Path
from typing import Any

from ...core.paths import WORKERS_ROOT
from ...schemas import RvcRealtimeStartRequest
from ..stream import (
    RealtimeWorkerError,
    decode_json,
    process_frame,
    read_message,
    terminate_subprocess,
    write_message,
)
from .engine import RvcEngine


RVC_IDLE_CACHE_SECONDS = 60

_RvcCacheKey = tuple[Any, ...]
_rvc_idle_worker: tuple[_RvcCacheKey, asyncio.subprocess.Process, dict[str, Any]] | None = None
_rvc_idle_generation = 0


def _file_signature(path: Path | None) -> tuple[str, int, int]:
    if path is None or not path.is_file():
        return ("", 0, 0)
    try:
        stat = path.stat()
    except OSError:
        return (str(path), 0, 0)
    return (str(path), stat.st_mtime_ns, stat.st_size)


async def _expire_rvc_idle_worker(generation: int, process: asyncio.subprocess.Process) -> None:
    await asyncio.sleep(RVC_IDLE_CACHE_SECONDS)
    global _rvc_idle_worker, _rvc_idle_generation
    if generation != _rvc_idle_generation or not _rvc_idle_worker:
        return
    if _rvc_idle_worker[1] is not process:
        return
    _rvc_idle_worker = None
    _rvc_idle_generation += 1
    await terminate_subprocess(process)


async def _take_rvc_idle_worker(
    cache_key: _RvcCacheKey,
) -> tuple[asyncio.subprocess.Process, dict[str, Any]] | None:
    global _rvc_idle_worker, _rvc_idle_generation
    cached = _rvc_idle_worker
    _rvc_idle_worker = None
    _rvc_idle_generation += 1
    if not cached:
        return None
    cached_key, process, ready = cached
    if cached_key != cache_key or process.returncode is not None:
        await terminate_subprocess(process)
        return None
    return process, ready


async def _cache_rvc_idle_worker(
    cache_key: _RvcCacheKey,
    process: asyncio.subprocess.Process,
    ready: dict[str, Any],
) -> None:
    global _rvc_idle_worker, _rvc_idle_generation
    previous = _rvc_idle_worker
    _rvc_idle_worker = (cache_key, process, ready)
    _rvc_idle_generation += 1
    generation = _rvc_idle_generation
    if previous and previous[1] is not process:
        await terminate_subprocess(previous[1])
    asyncio.create_task(_expire_rvc_idle_worker(generation, process))


async def close_idle_rvc_worker() -> None:
    global _rvc_idle_worker, _rvc_idle_generation
    cached = _rvc_idle_worker
    _rvc_idle_worker = None
    _rvc_idle_generation += 1
    if cached:
        await terminate_subprocess(cached[1])


class RealtimeRvcProcess:
    def __init__(
        self,
        engine: RvcEngine,
        request: RvcRealtimeStartRequest,
    ) -> None:
        self.engine = engine
        self.request = request
        self.process: asyncio.subprocess.Process | None = None
        self.ready: dict[str, Any] | None = None
        self.model_id, self.model_path, self.index_path = engine.resolve_model(
            request.voice_model_id,
            request.index_model_id,
        )
        if request.index_rate == 0:
            self.index_path = None
        self.cache_key: _RvcCacheKey = (
            str(engine.python_executable),
            _file_signature(self.model_path),
            _file_signature(self.index_path),
            _file_signature(engine.base_model_root / "hubert_base.pt"),
            _file_signature(engine.base_model_root / "rmvpe.pt"),
            request.sample_rate,
            request.block_ms,
            request.crossfade_ms,
            request.context_ms,
            request.right_context_ms,
            request.f0_method,
            request.index_rate,
            request.protect,
            os.getenv("SONG_VOICE_RVC_DEVICE", "auto"),
        )

    async def start(self) -> dict[str, Any]:
        worker_path = WORKERS_ROOT / "realtime_rvc_worker.py"
        if not worker_path.is_file():
            raise RealtimeWorkerError(f"RVC real-time worker not found: {worker_path}")

        cached = await _take_rvc_idle_worker(self.cache_key)
        if cached:
            self.process, self.ready = cached
            try:
                await self.set_pitch_shift(self.request.pitch_shift, reset=True)
            except Exception:
                process = self.process
                self.process = None
                if process is not None:
                    await terminate_subprocess(process)
                raise
            return self.ready

        command = [
            str(self.engine.python_executable),
            str(worker_path),
            "--model",
            str(self.model_path),
            "--base-model-root",
            str(self.engine.base_model_root),
            "--sample-rate",
            str(self.request.sample_rate),
            "--block-ms",
            str(self.request.block_ms),
            "--crossfade-ms",
            str(self.request.crossfade_ms),
            "--context-ms",
            str(self.request.context_ms),
            "--right-context-ms",
            str(self.request.right_context_ms),
            "--f0-method",
            self.request.f0_method,
            "--pitch-shift",
            str(self.request.pitch_shift),
            "--index-rate",
            str(self.request.index_rate),
            "--protect",
            str(self.request.protect),
            "--device",
            os.getenv("SONG_VOICE_RVC_DEVICE", "auto"),
        ]
        if self.index_path:
            command.extend(["--index", str(self.index_path)])

        environment = os.environ.copy()
        environment["PYTHONUNBUFFERED"] = "1"
        environment["RVC_MODEL_ROOT"] = str(self.engine.model_root)
        environment["RVC_BASE_MODEL_ROOT"] = str(self.engine.base_model_root)
        self.process = await asyncio.create_subprocess_exec(
            *command,
            cwd=str(worker_path.parent),
            env=environment,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        if self.process.stdin is None or self.process.stdout is None:
            raise RealtimeWorkerError("Could not open RVC real-time worker pipes")

        try:
            kind, payload = await asyncio.wait_for(read_message(self.process.stdout), timeout=180)
        except asyncio.TimeoutError as exc:
            raise RealtimeWorkerError("RVC real-time model loading timed out") from exc
        message = decode_json(kind, payload)
        if kind == b"E":
            raise RealtimeWorkerError(message.get("message", "RVC real-time worker failed to start"))
        if kind != b"J" or message.get("type") != "ready":
            raise RealtimeWorkerError("RVC real-time worker returned an invalid ready message")
        self.ready = message
        # The first RMVPE and CUDA kernels can still compile on the first
        # frame after the worker announces ready. Absorb that one-time cost
        # before exposing the WebSocket so live audio starts on the steady path.
        warmup_frames = int(message.get("block_frames", 0))
        if warmup_frames:
            await self.process_frame(b"\x00" * (warmup_frames * 4))
        return message

    async def set_pitch_shift(self, pitch_shift: int, *, reset: bool = False) -> dict[str, Any]:
        if not self.process or not self.process.stdin or not self.process.stdout or not self.ready:
            raise RealtimeWorkerError("RVC 实时推理进程未运行")
        if not self.ready.get("pitch_supported"):
            if not reset:
                raise ValueError("当前 RVC 音色未启用 F0，无法调整音高")
            pitch_shift = 0

        # Reuse the loaded model across different keys. An interrupted exchange
        # leaves an unread reply, so only put the worker back in cache on success.
        ready = self.ready
        self.ready = None
        expected = "reset" if reset else "pitch"
        try:
            async with asyncio.timeout(5):
                await write_message(self.process.stdin, b"N" if reset else b"P", str(pitch_shift).encode("ascii"))
                kind, payload = await read_message(self.process.stdout)
        except asyncio.TimeoutError as exc:
            raise RealtimeWorkerError("RVC 实时音高设置超时") from exc
        except OSError as exc:
            raise RealtimeWorkerError("RVC 实时推理进程通信失败") from exc
        message = decode_json(kind, payload)
        if kind == b"E":
            raise RealtimeWorkerError(message.get("message", "RVC 实时音高设置失败"))
        if message.get("type") != expected or message.get("pitch_shift") != pitch_shift:
            raise RealtimeWorkerError("RVC 实时音高确认值错误")
        ready["pitch_shift"] = pitch_shift
        self.ready = ready
        return message

    async def process_frame(self, payload: bytes) -> tuple[bytes, dict[str, Any]]:
        try:
            return await process_frame(self.process, self.ready, payload)
        except (Exception, asyncio.CancelledError):
            # A partial reply cannot be reused as the start of another stream.
            self.ready = None
            raise

    async def stop(self) -> None:
        # Keep the loaded worker idle so the next session with the same model
        # and stream settings can start without reloading all checkpoints.
        return

    async def close(self) -> None:
        process = self.process
        self.process = None
        if not process:
            return
        if process.returncode is not None or self.ready is None:
            await terminate_subprocess(process)
            return
        await _cache_rvc_idle_worker(self.cache_key, process, self.ready)
