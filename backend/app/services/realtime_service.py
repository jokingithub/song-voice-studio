from __future__ import annotations

import asyncio

from ..core.database import Database
from ..core.storage import Storage
from ..engines.rvc.engine import RvcEngine, RvcModelNotFound
from ..engines.rvc.realtime import RealtimeRvcProcess, close_idle_rvc_worker
from ..engines.seed_vc.engine import SeedVcEngine, SeedVcModelNotFound
from ..engines.seed_vc.realtime import RealtimeSeedVcProcess
from ..jobs.scheduler import JobScheduler
from ..schemas import RealtimeStartRequest, RvcRealtimeStartRequest

RealtimeProcess = RealtimeRvcProcess | RealtimeSeedVcProcess


class RealtimeUnavailable(RuntimeError):
    def __init__(self, code: str, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.retryable = retryable


async def prepare_seedvc(
    scheduler: JobScheduler,
    engine: SeedVcEngine,
    database: Database,
    storage: Storage,
    request: RealtimeStartRequest,
) -> RealtimeSeedVcProcess:
    if not await asyncio.to_thread(engine.device_available):
        raise RealtimeUnavailable(
            "GPU_NOT_AVAILABLE", "Seed-VC 实时变声需要 CUDA 或 Apple MPS 设备", retryable=True
        )
    reference = await asyncio.to_thread(database.get_artifact, request.reference_artifact_id)
    if not reference or reference["kind"] != "reference":
        raise RealtimeUnavailable(
            "REFERENCE_ARTIFACT_NOT_FOUND", "reference_artifact_id 必须指向已上传的 reference 产物"
        )
    reference_path = storage.path_for_key(reference["storage_key"])
    if not reference_path.is_file():
        raise RealtimeUnavailable("REFERENCE_FILE_NOT_FOUND", "参考音频文件不存在")

    await close_idle_rvc_worker()
    await scheduler.release_separator()
    try:
        return await asyncio.to_thread(RealtimeSeedVcProcess, engine, reference_path, request)
    except SeedVcModelNotFound as exc:
        raise RealtimeUnavailable("REALTIME_MODEL_NOT_FOUND", "指定的 Seed-VC 实时模型不可用") from exc


async def prepare_rvc(
    scheduler: JobScheduler,
    engine: RvcEngine,
    request: RvcRealtimeStartRequest,
) -> RealtimeRvcProcess:
    capabilities = await asyncio.to_thread(engine.realtime_capabilities)
    if not capabilities["available"]:
        raise RealtimeUnavailable(
            "RVC_REALTIME_UNAVAILABLE", capabilities.get("reason") or "RVC 实时推理环境未就绪", retryable=True
        )
    await scheduler.release_separator()
    try:
        return await asyncio.to_thread(RealtimeRvcProcess, engine, request)
    except RvcModelNotFound as exc:
        raise RealtimeUnavailable("RVC_REALTIME_MODEL_NOT_FOUND", str(exc)) from exc
