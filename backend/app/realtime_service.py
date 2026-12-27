from __future__ import annotations

import asyncio
import json
import os
import struct
from pathlib import Path
from typing import Any

from .rvc_engine import RvcEngine
from .schemas import RealtimeStartRequest, RvcRealtimeStartRequest
from .seed_vc_engine import SeedVcEngine


MESSAGE_HEADER = struct.Struct("<cI")
RVC_IDLE_CACHE_SECONDS = 60

_RvcCacheKey = tuple[Any, ...]
_rvc_idle_worker: tuple[_RvcCacheKey, asyncio.subprocess.Process, dict[str, Any]] | None = None
_rvc_idle_generation = 0


class RealtimeWorkerError(RuntimeError):
    pass


async def _read_exact(stream: asyncio.StreamReader, size: int) -> bytes:
    try:
        return await stream.readexactly(size)
    except asyncio.IncompleteReadError as exc:
        raise RealtimeWorkerError("Real-time worker exited unexpectedly") from exc


async def _read_message(stream: asyncio.StreamReader) -> tuple[bytes, bytes]:
    header = await _read_exact(stream, MESSAGE_HEADER.size)
    kind, size = MESSAGE_HEADER.unpack(header)
    return kind, await _read_exact(stream, size)


async def _write_message(stream: asyncio.StreamWriter, kind: bytes, payload: bytes = b"") -> None:
    stream.write(MESSAGE_HEADER.pack(kind, len(payload)))
    stream.write(payload)
    await stream.drain()


def _file_signature(path: Path | None) -> tuple[str, int, int]:
    if path is None or not path.is_file():
        return ("", 0, 0)
    try:
        stat = path.stat()
    except OSError:
        return (str(path), 0, 0)
    return (str(path), stat.st_mtime_ns, stat.st_size)


async def _terminate_subprocess(process: asyncio.subprocess.Process) -> None:
    if process.returncode is not None:
        return
    try:
        process.terminate()
    except ProcessLookupError:
        return
    try:
        await asyncio.wait_for(process.wait(), timeout=5)
    except asyncio.TimeoutError:
        try:
            process.kill()
        except ProcessLookupError:
            return
        await process.wait()


async def _expire_rvc_idle_worker(generation: int, process: asyncio.subprocess.Process) -> None:
    await asyncio.sleep(RVC_IDLE_CACHE_SECONDS)
    global _rvc_idle_worker, _rvc_idle_generation
    if generation != _rvc_idle_generation or not _rvc_idle_worker:
        return
    if _rvc_idle_worker[1] is not process:
        return
    _rvc_idle_worker = None
    _rvc_idle_generation += 1
    await _terminate_subprocess(process)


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
        await _terminate_subprocess(process)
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
        await _terminate_subprocess(previous[1])
    asyncio.create_task(_expire_rvc_idle_worker(generation, process))


async def close_idle_rvc_worker() -> None:
    global _rvc_idle_worker, _rvc_idle_generation
    cached = _rvc_idle_worker
    _rvc_idle_worker = None
    _rvc_idle_generation += 1
    if cached:
        await _terminate_subprocess(cached[1])


class RealtimeSeedVcProcess:
    def __init__(
        self,
        engine: SeedVcEngine,
        reference_path: Path,
        request: RealtimeStartRequest,
    ) -> None:
        self.engine = engine
        self.reference_path = reference_path.resolve()
        self.request = request
        self.process: asyncio.subprocess.Process | None = None
        self.ready: dict[str, Any] | None = None
        self.model_id, self.checkpoint, self.config, self.definition = engine.resolve_realtime_model(
            request.voice_model_id
        )

    async def start(self) -> dict[str, Any]:
        worker_path = Path(__file__).resolve().parents[1] / "realtime_seed_vc_worker.py"
        if not worker_path.is_file():
            raise RealtimeWorkerError(f"Seed-VC real-time worker not found: {worker_path}")
        if not self.reference_path.is_file():
            raise RealtimeWorkerError(f"Reference audio not found: {self.reference_path}")

        command = [
            str(self.engine.python_executable),
            str(worker_path),
            "--seed-vc-source",
            str(self.engine.source_dir),
            "--model-root",
            str(self.engine.model_root),
            "--checkpoint",
            str(self.checkpoint),
            "--config",
            str(self.config),
            "--reference",
            str(self.reference_path),
            "--sample-rate",
            str(self.request.sample_rate),
            "--block-ms",
            str(self.request.block_ms),
            "--crossfade-ms",
            str(self.request.crossfade_ms),
            "--diffusion-steps",
            str(self.request.diffusion_steps),
            "--inference-cfg-rate",
            str(self.request.inference_cfg_rate),
            "--max-prompt-length",
            str(self.request.max_prompt_length),
            "--extra-context-ms",
            str(self.request.extra_context_ms),
            "--extra-model-context-ms",
            str(self.request.extra_model_context_ms),
            "--extra-right-ms",
            str(self.request.extra_right_ms),
            "--gpu",
            "0",
        ]
        # The Whisper Small fallback checkpoint contains float32 modules that
        # do not work with the upstream real-time fp16 autocast path.  Keep
        # fp16 for the dedicated XLSR Tiny real-time checkpoint, and use the
        # stable fp32 path for the fallback automatically.
        effective_fp16 = self.request.fp16 and bool(self.definition.get("realtime_capable"))
        if effective_fp16:
            command.append("--fp16")
        if self.request.adaptive_diffusion:
            command.append("--adaptive-diffusion")

        environment = os.environ.copy()
        environment["PYTHONUNBUFFERED"] = "1"
        self.process = await asyncio.create_subprocess_exec(
            *command,
            cwd=str(self.engine.source_dir),
            env=environment,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        if self.process.stdin is None or self.process.stdout is None:
            raise RealtimeWorkerError("Could not open Seed-VC real-time worker pipes")

        try:
            kind, payload = await asyncio.wait_for(_read_message(self.process.stdout), timeout=180)
        except asyncio.TimeoutError as exc:
            raise RealtimeWorkerError("Seed-VC real-time model loading timed out") from exc
        message = _decode_json(kind, payload)
        if kind == b"E":
            raise RealtimeWorkerError(message.get("message", "Seed-VC real-time worker failed to start"))
        if kind != b"J" or message.get("type") != "ready":
            raise RealtimeWorkerError("Seed-VC real-time worker returned an invalid ready message")
        message["fp16"] = effective_fp16
        self.ready = message
        # The first CUDA inference includes kernel and cache initialization and
        # can take about two seconds.  Run it before the WebSocket ready event
        # so the first real microphone frame follows the steady-state path.
        warmup_samples = int(message.get("block_frames", 0))
        if warmup_samples:
            await self.process_frame(b"\x00" * (warmup_samples * 4))
        return message

    async def process_frame(self, payload: bytes) -> tuple[bytes, dict[str, Any]]:
        if not self.process or self.process.stdin is None or self.process.stdout is None:
            raise RealtimeWorkerError("Seed-VC real-time worker is not running")
        expected_frames = int((self.ready or {}).get("block_frames", 0))
        expected_bytes = expected_frames * 4
        if expected_bytes and len(payload) != expected_bytes:
            raise RealtimeWorkerError(
                f"Expected {expected_frames} float32 samples, received {len(payload) // 4}"
            )
        await _write_message(self.process.stdin, b"A", payload)
        output: bytes | None = None
        metrics: dict[str, Any] | None = None
        while output is None or metrics is None:
            kind, message_payload = await _read_message(self.process.stdout)
            if kind == b"R":
                output = message_payload
            elif kind == b"J":
                metrics = _decode_json(kind, message_payload)
            elif kind == b"E":
                error = _decode_json(kind, message_payload)
                raise RealtimeWorkerError(error.get("message", "Seed-VC real-time inference failed"))
            else:
                raise RealtimeWorkerError("Seed-VC real-time worker returned an invalid frame message")
        return output, metrics

    async def stop(self) -> None:
        if not self.process or self.process.stdin is None or self.process.stdout is None:
            return
        if self.process.returncode is not None:
            return
        try:
            await _write_message(self.process.stdin, b"S")
            await asyncio.wait_for(_read_message(self.process.stdout), timeout=2)
        except (asyncio.TimeoutError, RealtimeWorkerError, BrokenPipeError):
            pass

    async def close(self) -> None:
        if not self.process:
            return
        if self.process.returncode is None:
            self.process.terminate()
            try:
                await asyncio.wait_for(self.process.wait(), timeout=5)
            except asyncio.TimeoutError:
                self.process.kill()
                await self.process.wait()
        self.process = None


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
        self.cache_key: _RvcCacheKey = (
            str(engine.python_executable),
            _file_signature(self.model_path),
            _file_signature(self.index_path),
            _file_signature(engine.base_model_root / "hubert_base.pt"),
            _file_signature(engine.base_model_root / "rmvpe.pt"),
            request.sample_rate,
            request.block_ms,
            request.context_ms,
            request.right_context_ms,
            request.f0_method,
            request.pitch_shift,
            request.index_rate,
            request.protect,
            os.getenv("SONG_VOICE_RVC_DEVICE", "auto"),
        )

    async def start(self) -> dict[str, Any]:
        worker_path = Path(__file__).resolve().parents[1] / "realtime_rvc_worker.py"
        if not worker_path.is_file():
            raise RealtimeWorkerError(f"RVC real-time worker not found: {worker_path}")

        cached = await _take_rvc_idle_worker(self.cache_key)
        if cached:
            self.process, self.ready = cached
            try:
                await self._reset_cached_worker()
            except Exception:
                process = self.process
                self.process = None
                if process is not None:
                    await _terminate_subprocess(process)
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
            kind, payload = await asyncio.wait_for(_read_message(self.process.stdout), timeout=180)
        except asyncio.TimeoutError as exc:
            raise RealtimeWorkerError("RVC real-time model loading timed out") from exc
        message = _decode_json(kind, payload)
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

    async def _reset_cached_worker(self) -> None:
        if not self.process or not self.process.stdin or not self.process.stdout:
            raise RealtimeWorkerError("Cached RVC real-time worker is not running")
        await _write_message(self.process.stdin, b"N")
        try:
            kind, payload = await asyncio.wait_for(_read_message(self.process.stdout), timeout=5)
        except asyncio.TimeoutError as exc:
            raise RealtimeWorkerError("Cached RVC real-time worker did not reset in time") from exc
        message = _decode_json(kind, payload)
        if kind == b"E":
            raise RealtimeWorkerError(message.get("message", "Cached RVC real-time worker failed to reset"))
        if kind != b"J" or message.get("type") != "reset":
            raise RealtimeWorkerError("Cached RVC real-time worker returned an invalid reset message")

    async def process_frame(self, payload: bytes) -> tuple[bytes, dict[str, Any]]:
        if not self.process or self.process.stdin is None or self.process.stdout is None:
            raise RealtimeWorkerError("RVC real-time worker is not running")
        expected_frames = int((self.ready or {}).get("block_frames", 0))
        expected_bytes = expected_frames * 4
        if expected_bytes and len(payload) != expected_bytes:
            raise RealtimeWorkerError(
                f"Expected {expected_frames} float32 samples, received {len(payload) // 4}"
            )
        await _write_message(self.process.stdin, b"A", payload)
        output: bytes | None = None
        metrics: dict[str, Any] | None = None
        while output is None or metrics is None:
            kind, message_payload = await _read_message(self.process.stdout)
            if kind == b"R":
                output = message_payload
            elif kind == b"J":
                metrics = _decode_json(kind, message_payload)
            elif kind == b"E":
                error = _decode_json(kind, message_payload)
                raise RealtimeWorkerError(error.get("message", "RVC real-time inference failed"))
            else:
                raise RealtimeWorkerError("RVC real-time worker returned an invalid frame message")
        return output, metrics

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
            await _terminate_subprocess(process)
            return
        await _cache_rvc_idle_worker(self.cache_key, process, self.ready)


def _decode_json(kind: bytes, payload: bytes) -> dict[str, Any]:
    if kind not in {b"J", b"E"}:
        raise RealtimeWorkerError("Real-time worker returned a non-JSON message")
    try:
        value = json.loads(payload.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise RealtimeWorkerError("Real-time worker returned malformed JSON") from exc
    if not isinstance(value, dict):
        raise RealtimeWorkerError("Real-time worker returned an invalid JSON object")
    return value
