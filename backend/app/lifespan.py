from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI

from .dependencies import Resources


@asynccontextmanager
async def lifespan(app: FastAPI):
    resources: Resources = app.state.resources
    await asyncio.to_thread(resources.database.recover_interrupted_jobs)
    try:
        yield
    finally:
        await resources.scheduler.shutdown()
