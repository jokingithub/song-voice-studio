from __future__ import annotations

from pydantic import BaseModel


class StoragePathsUpdate(BaseModel):
    runtime_root: str | None = None
    model_root: str | None = None
