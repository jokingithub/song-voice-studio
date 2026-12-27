from __future__ import annotations

import asyncio
import json
import os
import struct
from pathlib import Path
from typing import Any

from .schemas import RealtimeStartRequest
from .seed_vc_engine import SeedVcEngine


MESSAGE_HEADER = struct.Struct("<cI")


class RealtimeWorkerError(RuntimeError):
    pass


async def _read_exact(stream: asyncio.StreamReader, size: int) -> bytes:
    try:
        return await stream.readexactly(size)
    except asyncio.IncompleteReadError as exc:
        raise RealtimeWorkerError("Seed-VC real-time worker exited unexpectedly") from exc


async def _read_message(stream: asyncio.StreamReader) -> tuple[bytes, bytes]:
    header = await _read_exact(stream, MESSAGE_HEADER.size)
    kind, size = MESSAGE_HEADER.unpack(header)
    return kind, await _read_exact(stream, size)


async def _write_message(stream: asyncio.StreamWriter, kind: bytes, payload: bytes = b"") -> None:
    stream.write(MESSAGE_HEADER.pack(kind, len(payload)))
    stream.write(payload)
    await stream.drain()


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


def _decode_json(kind: bytes, payload: bytes) -> dict[str, Any]:
    if kind not in {b"J", b"E"}:
        raise RealtimeWorkerError("Seed-VC real-time worker returned a non-JSON message")
    try:
        value = json.loads(payload.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise RealtimeWorkerError("Seed-VC real-time worker returned malformed JSON") from exc
    if not isinstance(value, dict):
        raise RealtimeWorkerError("Seed-VC real-time worker returned an invalid JSON object")
    return value
