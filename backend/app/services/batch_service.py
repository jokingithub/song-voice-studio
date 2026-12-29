from __future__ import annotations

import asyncio
import logging

from ..core.batches import BatchStep, advance_item, cancel_items
from ..core.database import utc_now
from ..dependencies import Resources
from .conversion_service import run_conversion_job, run_rvc_conversion_job
from .mixing_service import run_mixing_job
from .separation_service import run_separation_job


async def run_item(resources: Resources, step: BatchStep) -> None:
    """Run one file in order. Each stage competes for the normal CPU or GPU slot."""
    database = resources.database
    engines = {
        "audio-separator": (run_separation_job, resources.models.separator),
        "seedvc": (run_conversion_job, resources.models.seed_vc),
        "rvc": (run_rvc_conversion_job, resources.models.rvc),
        "audio-mixer": (run_mixing_job, resources.mixer),
    }
    current: BatchStep | None = step
    while current:
        job = await asyncio.to_thread(database.get_job, current.job_id)
        if not job:
            return
        if job["status"] == "queued":
            handler, engine = engines[job["engine"]]
            try:
                await resources.scheduler.run(handler, database, resources.storage, engine, job, current.payload)
            except Exception as exc:
                logging.getLogger(__name__).exception("Batch job %s failed", job["id"])
                await asyncio.to_thread(
                    database.update_job, job["id"], status="failed", message="批量任务执行失败",
                    error_code="WORKER_FAILED", error_message=str(exc), finished_at=utc_now(),
                )
        current = await asyncio.to_thread(advance_item, database, job["id"])


async def cancel(resources: Resources, batch_id: str, item_id: str | None) -> None:
    jobs = await asyncio.to_thread(cancel_items, resources.database, batch_id, item_id, utc_now())
    for job_id in jobs:
        resources.scheduler.cancel(job_id)
