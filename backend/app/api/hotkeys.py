from __future__ import annotations

import asyncio
import json
from threading import Event, Thread

from anyio import CancelScope
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..core.hotkeys import Hotkey, HotkeyError, parse_hotkeys, watch_hotkeys
from .realtime import _send_error


router = APIRouter()


async def _stream_hotkeys(websocket: WebSocket, bindings: dict[int, Hotkey]) -> None:
    loop = asyncio.get_running_loop()
    events: asyncio.Queue[dict | HotkeyError] = asyncio.Queue()
    stop = Event()

    def publish(event: dict | HotkeyError) -> None:
        loop.call_soon_threadsafe(events.put_nowait, event)

    def monitor() -> None:
        try:
            watch_hotkeys(bindings, stop, publish)
        except HotkeyError as exc:
            publish(exc)
        except Exception:
            publish(HotkeyError("HOTKEYS_FAILED", "全局快捷键监听失败，请重新连接"))

    async def send_events() -> None:
        while True:
            event = await events.get()
            if isinstance(event, HotkeyError):
                raise event
            await websocket.send_json(event)

    worker = Thread(target=monitor, name="studio-hotkeys", daemon=True)
    worker.start()
    incoming = asyncio.create_task(websocket.receive())
    outgoing = asyncio.create_task(send_events())
    try:
        done, _ = await asyncio.wait((incoming, outgoing), return_when=asyncio.FIRST_COMPLETED)
        if incoming in done:
            if incoming.result()["type"] != "websocket.disconnect":
                raise ValueError("修改快捷键时请断开后重新连接")
            return
        await outgoing
    finally:
        stop.set()
        incoming.cancel()
        outgoing.cancel()
        # Finish unregistering even when the peer disconnects during the handshake.
        with CancelScope(shield=True):
            await asyncio.gather(incoming, outgoing, return_exceptions=True)
            await asyncio.to_thread(worker.join)


@router.websocket("/realtime/hotkeys")
async def realtime_hotkeys(websocket: WebSocket) -> None:
    await websocket.accept()
    try:
        first = await asyncio.wait_for(websocket.receive(), timeout=15)
        if first["type"] == "websocket.disconnect":
            return
        bindings = parse_hotkeys(json.loads(first.get("text") or ""))
        await _stream_hotkeys(websocket, bindings)
    except WebSocketDisconnect:
        return
    except (TimeoutError, json.JSONDecodeError):
        await _send_error(websocket, "HOTKEY_CONFIG_INVALID", "请在连接后发送快捷键 JSON 配置", 1008)
    except ValueError as exc:
        await _send_error(websocket, "HOTKEY_CONFIG_INVALID", str(exc), 1008)
    except HotkeyError as exc:
        await _send_error(websocket, exc.code, str(exc), 1013 if exc.code == "HOTKEY_CONFLICT" else 1011)
