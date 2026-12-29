from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class JobResponse(BaseModel):
    id: str
    project_id: str
    type: Literal["separation", "voice_conversion", "tts", "alignment", "mixing", "export"]
    status: Literal["queued", "running", "completed", "failed", "cancelled"]
    stage: Literal["validating", "separating", "converting", "synthesizing", "aligning", "mixing", "exporting"]
    engine: str | None = None
    progress: int = Field(ge=0, le=100)
    message: str | None = None
    error_code: str | None = None
    error_message: str | None = None
    metrics: dict[str, Any] | None = None
    created_at: str
    started_at: str | None = None
    finished_at: str | None = None
