"""Discover local Windows effects without loading plugin code into the API process."""
from __future__ import annotations

import asyncio
import hashlib
import importlib.util
import os
import subprocess
import sys
from pathlib import Path

from ..core.paths import WORKERS_ROOT
from ..core.settings import RUNTIME_ROOT
from .stream import RealtimeWorkerError, decode_json, read_message, terminate_subprocess, write_message


_HOST_LIBS = RUNTIME_ROOT / "tools" / "vst-host"


def _plugins() -> dict[str, Path]:
    if os.name != "nt":
        return {}
    roots = [Path(os.environ.get("COMMONPROGRAMFILES", "C:/Program Files/Common Files")) / "VST3"]
    if local := os.environ.get("LOCALAPPDATA"):
        roots.append(Path(local) / "Programs/Common/VST3")
    if custom := os.environ.get("SONG_VOICE_VST3_DIR"):
        roots.append(Path(custom))
    found = {}
    for root in roots:
        for folder, directories, files in os.walk(root):
            # A VST3 bundle itself contains another .vst3 file. Advertise the bundle once.
            for name in directories + files:
                if not name.lower().endswith(".vst3"):
                    continue
                if name in directories:
                    directories.remove(name)
                path = (Path(folder) / name).resolve()
                if path.is_relative_to(root.resolve()):
                    key = hashlib.sha256(os.fsencode(str(path).casefold())).hexdigest()[:24]
                    found[key] = path
    return found


def vst_catalog() -> dict:
    if os.name != "nt":
        return {"available": False, "items": [], "reason": "VST3 宿主需要 Windows 桌面运行环境"}
    if not (_HOST_LIBS / "pedalboard").is_dir() and not importlib.util.find_spec("pedalboard"):
        return {"available": False, "items": [], "reason": "请在后端环境安装 pedalboard"}
    items = [{"id": key, "name": path.stem} for key, path in _plugins().items()]
    if not items:
        return {"available": False, "items": [], "reason": "未在 Windows VST3 插件目录找到效果器"}
    return {"available": True, "items": sorted(items, key=lambda item: item["name"].casefold())}


class VstHost:
    def __init__(self) -> None:
        self.process: asyncio.subprocess.Process | None = None
        self.plugin_id: str | None = None
        self.latency_samples = 0

    async def configure(self, plugin_id: str | None, rate: int) -> None:
        if plugin_id == self.plugin_id and (not self.process or self.process.returncode is None):
            return
        if plugin_id is None:
            await self.close()
            return
        path = (await asyncio.to_thread(_plugins)).get(plugin_id)
        if not path:
            raise ValueError("VST3 插件不存在，请刷新插件列表")
        worker = await asyncio.create_subprocess_exec(
            sys.executable, str(WORKERS_ROOT / "vst_host.py"), str(path), str(rate), str(_HOST_LIBS),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        try:
            async with asyncio.timeout(20):
                kind, data = await read_message(worker.stdout)
            ready = decode_json(kind, data)
            if kind != b"J":
                raise ValueError(ready.get("message", "插件加载失败"))
            await self.close()
            self.process, self.plugin_id = worker, plugin_id
            self.latency_samples = int(ready["latency_samples"])
        except BaseException:
            await terminate_subprocess(worker)
            raise

    async def process_audio(self, payload: bytes) -> bytes:
        if not self.process:
            return payload
        async with asyncio.timeout(0.6):
            await write_message(self.process.stdin, b"A", payload)
            kind, data = await read_message(self.process.stdout)
        if kind != b"R" or len(data) != len(payload):
            raise RealtimeWorkerError("VST3 返回异常音频帧")
        return data

    async def close(self) -> None:
        worker, self.process = self.process, None
        self.plugin_id = None
        self.latency_samples = 0
        if worker:
            if worker.returncode is None:
                try:
                    await write_message(worker.stdin, b"Q")
                    await asyncio.wait_for(worker.wait(), timeout=0.4)
                except (OSError, TimeoutError, RuntimeError):
                    pass
            await terminate_subprocess(worker)
