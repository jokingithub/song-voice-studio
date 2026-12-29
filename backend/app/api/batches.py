from __future__ import annotations

import asyncio

from fastapi import APIRouter, BackgroundTasks, HTTPException

from ..core import batches
from ..core.database import utc_now
from ..dependencies import Resources, ResourcesDep
from ..schemas.batches import Batch, BatchList, BatchRequest
from ..services.batch_service import cancel, run_item

router = APIRouter(prefix="/batches")


@router.get("", response_model=BatchList)
def list_batches(resources: ResourcesDep) -> dict:
    return {"items": batches.list_batches(resources.database)}


@router.get("/{batch_id}", response_model=Batch)
def get_batch(resources: ResourcesDep, batch_id: str) -> dict:
    result = batches.list_batches(resources.database, batch_id)
    if not result:
        raise HTTPException(status_code=404, detail="批次不存在")
    return result[0]


@router.post("", response_model=Batch, status_code=202)
def create_batch(resources: ResourcesDep, payload: BatchRequest, background_tasks: BackgroundTasks) -> dict:
    try:
        batch_id, steps = batches.create_batch(
            resources.database, [item.model_dump() for item in payload.items], utc_now(),
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    for step in steps:
        background_tasks.add_task(run_item, resources, step)
    return get_batch(resources, batch_id)


async def _cancel(resources: Resources, batch_id: str, item_id: str | None = None) -> dict:
    try:
        await cancel(resources, batch_id, item_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return await asyncio.to_thread(get_batch, resources, batch_id)


@router.post("/{batch_id}/cancel", response_model=Batch, status_code=202)
async def cancel_batch(resources: ResourcesDep, batch_id: str) -> dict:
    return await _cancel(resources, batch_id)


@router.post("/{batch_id}/items/{item_id}/cancel", response_model=Batch, status_code=202)
async def cancel_batch_item(resources: ResourcesDep, batch_id: str, item_id: str) -> dict:
    return await _cancel(resources, batch_id, item_id)


@router.post("/{batch_id}/items/{item_id}/retry", response_model=Batch, status_code=202)
def retry_batch_item(
    resources: ResourcesDep, batch_id: str, item_id: str, background_tasks: BackgroundTasks,
) -> dict:
    try:
        step = batches.retry_item(resources.database, resources.storage, batch_id, item_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    background_tasks.add_task(run_item, resources, step)
    return get_batch(resources, batch_id)
