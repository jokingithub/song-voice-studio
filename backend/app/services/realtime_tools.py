from __future__ import annotations

import asyncio
import logging
import math
import time

import numpy as np

from ..audio.effects import EffectsChain
from ..core.database import Database
from ..core.storage import Storage
from ..engines.rvc.realtime import RealtimeRvcProcess
from ..engines.stream import RealtimeWorkerError
from ..engines.vst import VstHost
from ..schemas.realtime import RealtimeEffects, RvcPitchChange, StartRecording, TuneRequest
from .realtime_service import RealtimeProcess
from .recording import SessionRecording


def tune(request: TuneRequest) -> dict:
    block, buffer = request.block_ms, request.buffer_ms
    utilization = request.inference_ms / block
    if request.dropped_blocks or utilization >= 0.85 or (request.gpu_load or 0) >= 95:
        block = max(block + 20, 20 * math.ceil(request.inference_ms / 15))
        buffer += 20
        reason = "出现丢块或推理余量不足，增加分块时长和播放缓冲"
    elif request.inference_ms == 0:
        reason = "请在实时会话收到推理耗时后重新分析"
    elif utilization < 0.55 and request.latency_ms > block + 30:
        block -= 20
        buffer -= 10
        reason = "推理有余量，缩短音频分块与播放缓冲以降低延迟"
    else:
        reason = "当前音频流稳定，沿用现有参数"
    return {"block_ms": min(400, max(80, block)), "buffer_ms": min(250, max(15, buffer)), "reason": reason}


class RealtimeTools:
    def __init__(self, database: Database, storage: Storage, rate: int, frames: int) -> None:
        self.database, self.storage = database, storage
        self.rate, self.frames = rate, frames
        self.chain = EffectsChain(rate)
        self.effects_active = False
        self.vst = VstHost()
        self.vst_error: str | None = None
        self.bypass = False
        self.recording: SessionRecording | None = None

    async def command(self, request: dict, process: RealtimeProcess | None = None) -> dict | None:
        action = request.get("type")
        if action == "pitch" and isinstance(process, RealtimeRvcProcess):
            try:
                change = RvcPitchChange.model_validate(request)
                return await process.set_pitch_shift(change.pitch_shift)
            except ValueError as exc:
                return {"type": "error", "code": "INVALID_COMMAND", "message": str(exc)}

        error_code = "INVALID_COMMAND"
        try:
            if action == "effects":
                error_code = "EFFECTS_FAILED"
                settings = RealtimeEffects.model_validate(request.get("effects"))
                await self.vst.configure(settings.vst_id, self.rate)
                self.chain.settings = settings
                self.effects_active = settings != RealtimeEffects()
                self.vst_error = None
                return {"type": "effects", "active": True, "vst_latency_samples": self.vst.latency_samples}
            if action == "bypass" and isinstance(request.get("enabled"), bool):
                self.bypass = request["enabled"]
                return None
            if action == "record":
                error_code = "RECORD_FAILED"
                if self.recording:
                    raise ValueError("已在录制，请先停止当前录音")
                params = StartRecording.model_validate(request)
                self.recording = await asyncio.to_thread(SessionRecording, self.database, self.storage, params, self.rate)
                return {"type": "recording"}
            if action == "record_stop":
                error_code = "RECORD_FAILED"
                if not self.recording:
                    raise ValueError("没有正在进行的录音")
                current, self.recording = self.recording, None
                return await asyncio.to_thread(current.finish)
            raise ValueError("不支持的实时会话命令")
        except (ValueError, LookupError, OSError, RuntimeError) as exc:
            return {"type": "error", "code": error_code, "message": str(exc) or "操作超时"}

    async def frame(self, process: RealtimeProcess, payload: bytes) -> tuple[bytes, dict]:
        if len(payload) != self.frames * 4 or not np.isfinite(np.frombuffer(payload, dtype="<f4")).all():
            raise RealtimeWorkerError("实时音频帧长度或采样值无效")
        if self.bypass:
            result = payload
            metrics = {"type": "metrics", "samples": self.frames, "sample_rate": self.rate, "inference_ms": 0}
        else:
            result, metrics = await process.process_frame(payload)
        metrics.update(effects_ms=0.0, vst_ms=0.0)
        if not self.bypass and self.effects_active:
            start = time.perf_counter()
            result = self.chain.process(result)
            metrics["effects_ms"] = round((time.perf_counter() - start) * 1000, 3)
            if self.vst.plugin_id and not self.chain.settings.vst_bypass:
                start = time.perf_counter()
                try:
                    result = await self.vst.process_audio(result)
                    metrics["vst_latency_samples"] = self.vst.latency_samples
                except (RuntimeError, OSError, ValueError):
                    await self.vst.close()
                    self.vst_error = "插件已超时或异常退出，已回退到内置效果"
                metrics["vst_ms"] = round((time.perf_counter() - start) * 1000, 3)
        if self.vst_error:
            metrics["vst_error"] = self.vst_error
        if self.recording:
            try:
                self.recording.write(payload, result)
            except (ValueError, OSError, RuntimeError) as exc:
                current, self.recording = self.recording, None
                await asyncio.to_thread(current.abort, exc)
                metrics["record_error"] = str(exc)
        return result, metrics

    async def close(self) -> None:
        try:
            if self.recording:
                result = await self.command({"type": "record_stop"})
                if result and result["type"] == "error":
                    logging.getLogger(__name__).warning("会话结束时录音保存失败: %s", result["message"])
        finally:
            await self.vst.close()
