from __future__ import annotations

import asyncio
import json
import struct
from contextlib import suppress
from typing import Any

MESSAGE_HEADER = struct.Struct("<cI")


class RealtimeWorkerError(RuntimeError):
    pass


async def _read_exact(stream: asyncio.StreamReader, size: int) -> bytes:
    try:
        return await stream.readexactly(size)
    except asyncio.IncompleteReadError as exc:
        raise RealtimeWorkerError("Real-time worker exited unexpectedly") from exc


async def read_message(stream: asyncio.StreamReader) -> tuple[bytes, bytes]:
    header = await _read_exact(stream, MESSAGE_HEADER.size)
    kind, size = MESSAGE_HEADER.unpack(header)
    return kind, await _read_exact(stream, size)


async def write_message(stream: asyncio.StreamWriter, kind: bytes, payload: bytes = b"") -> None:
    stream.write(MESSAGE_HEADER.pack(kind, len(payload)))
    stream.write(payload)
    await stream.drain()


def decode_json(kind: bytes, payload: bytes) -> dict[str, Any]:
    if kind not in {b"J", b"E"}:
        raise RealtimeWorkerError("Real-time worker returned a non-JSON message")
    try:
        value = json.loads(payload.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise RealtimeWorkerError("Real-time worker returned malformed JSON") from exc
    if not isinstance(value, dict):
        raise RealtimeWorkerError("Real-time worker returned an invalid JSON object")
    return value


async def process_frame(
    process: asyncio.subprocess.Process | None, ready: dict[str, Any] | None, payload: bytes,
) -> tuple[bytes, dict[str, Any]]:
    if not process or process.stdin is None or process.stdout is None:
        raise RealtimeWorkerError("实时推理进程未运行")
    frames = int((ready or {}).get("block_frames", 0))
    if frames and len(payload) != frames * 4:
        raise RealtimeWorkerError(f"Expected {frames} float32 samples, received {len(payload) // 4}")
    output = metrics = None
    try:
        async with asyncio.timeout(30):
            await write_message(process.stdin, b"A", payload)
            while output is None or metrics is None:
                kind, data = await read_message(process.stdout)
                if kind == b"R":
                    output = data
                elif kind == b"J":
                    metrics = decode_json(kind, data)
                elif kind == b"E":
                    raise RealtimeWorkerError(decode_json(kind, data).get("message", "实时推理失败"))
                else:
                    raise RealtimeWorkerError("实时推理进程返回了未知消息")
    except TimeoutError as exc:
        raise RealtimeWorkerError("实时音频帧处理超时，请重新连接") from exc
    return output, metrics


async def terminate_subprocess(process: asyncio.subprocess.Process) -> None:
    # Windows may signal process exit before the last pipe callback runs.
    # Drain any unfinished frame while the owning event loop is still alive.
    if process.stdin is not None:
        process.stdin.close()
    if process.returncode is None:
        with suppress(ProcessLookupError):
            process.terminate()
    try:
        await asyncio.wait_for(process.communicate(), timeout=5)
    except asyncio.TimeoutError:
        with suppress(ProcessLookupError):
            process.kill()
        await process.communicate()
