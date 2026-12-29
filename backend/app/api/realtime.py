from __future__ import annotations

import asyncio
import json
from contextlib import suppress
from typing import Literal

from anyio import CancelScope
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..dependencies import Resources, ResourcesDep
from ..engines.stream import RealtimeWorkerError
from ..schemas import RealtimeStartRequest, RvcRealtimeStartRequest
from ..services.realtime_service import (
    RealtimeProcess,
    RealtimeUnavailable,
    prepare_rvc,
    prepare_seedvc,
)

router = APIRouter()


@router.get("/realtime/capabilities")
def get_realtime_capabilities(resources: ResourcesDep) -> dict:
    engine = resources.models.seed_vc
    return engine.realtime_capabilities(gpu_available=engine.device_available())


@router.get("/realtime/rvc/capabilities")
def get_rvc_realtime_capabilities(resources: ResourcesDep) -> dict:
    return resources.models.rvc.realtime_capabilities()


@router.websocket("/realtime/seedvc")
async def realtime_seedvc(websocket: WebSocket, resources: ResourcesDep) -> None:
    await _run_session(websocket, resources, "seedvc")


@router.websocket("/realtime/rvc")
async def realtime_rvc(websocket: WebSocket, resources: ResourcesDep) -> None:
    await _run_session(websocket, resources, "rvc")


async def _send_error(websocket: WebSocket, code: str, message: str, close_code: int) -> None:
    # A peer may have disconnected while the worker was loading or shutting down.
    with suppress(WebSocketDisconnect, RuntimeError, OSError):
        await websocket.send_json({"type": "error", "code": code, "message": message})
        await websocket.close(code=close_code)


async def _run_session(websocket: WebSocket, resources: Resources, engine: Literal["seedvc", "rvc"]) -> None:
    await websocket.accept()
    scheduler = resources.scheduler
    if scheduler.gpu.locked():
        await _send_error(websocket, "REALTIME_SESSION_BUSY", "当前有推理任务或实时会话正在执行，请稍后重试", 1013)
        return

    try:
        async with scheduler.gpu:
            first_message = await asyncio.wait_for(websocket.receive_json(), timeout=15)
            if engine == "rvc":
                process = await prepare_rvc(
                    scheduler, resources.models.rvc, RvcRealtimeStartRequest.model_validate(first_message)
                )
                details = {"engine": "rvc", "mode": "realtime"}
            else:
                process = await prepare_seedvc(
                    scheduler,
                    resources.models.seed_vc,
                    resources.database,
                    resources.storage,
                    RealtimeStartRequest.model_validate(first_message),
                )
                mode = "realtime" if process.definition.get("realtime_capable") else "experimental_fallback"
                details = {"mode": mode}

            try:
                ready = await process.start()
                await websocket.send_json({"type": "ready", "model_id": process.model_id, **details, **ready})
                await _stream(websocket, process)
            finally:
                # Finish caching or closing the worker before another job takes the GPU.
                with CancelScope(shield=True):
                    await process.close()
    except WebSocketDisconnect:
        return
    except RealtimeUnavailable as exc:
        await _send_error(websocket, exc.code, str(exc), 1013 if exc.retryable else 1008)
    except RealtimeWorkerError as exc:
        await _send_error(websocket, "REALTIME_WORKER_FAILED", str(exc), 1011)
    except Exception as exc:
        await _send_error(websocket, "REALTIME_SESSION_FAILED", str(exc), 1011)


async def _stream(websocket: WebSocket, process: RealtimeProcess) -> None:
    while True:
        message = await websocket.receive()
        if message["type"] == "websocket.disconnect":
            return
        if message.get("bytes") is not None:
            output, metrics = await process.process_frame(message["bytes"])
            await websocket.send_bytes(output)
            await websocket.send_json(metrics)
            continue
        if message.get("text") is None:
            continue
        try:
            command = json.loads(message["text"])
        except json.JSONDecodeError:
            await websocket.send_json({"type": "error", "code": "INVALID_COMMAND", "message": "实时会话命令不是有效 JSON"})
            continue
        command_type = command.get("type")
        if command_type == "stop":
            await process.stop()
            await websocket.send_json({"type": "stopped"})
            return
        if command_type == "ping":
            await websocket.send_json({"type": "pong"})
            continue
        await websocket.send_json({"type": "error", "code": "INVALID_COMMAND", "message": "不支持的实时会话命令"})
