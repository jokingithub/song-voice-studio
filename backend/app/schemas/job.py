from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


JobType = Literal[
    "separation", "voice_conversion", "tts", "alignment", "mixing", "export", "analysis", "restoration",
    "stems", "slicing", "timeline", "training", "transcription", "dubbing", "video",
]


class JobResponse(BaseModel):
    id: str
    project_id: str
    type: JobType
    status: Literal["queued", "running", "completed", "failed", "cancelled"]
    stage: Literal[
        "validating", "separating", "converting", "synthesizing", "aligning", "mixing", "exporting",
        "analyzing", "restoring", "slicing", "rendering", "training", "transcribing",
    ]
    engine: str | None = None
    progress: int = Field(ge=0, le=100)
    message: str | None = None
    error_code: str | None = None
    error_message: str | None = None
    metrics: dict[str, Any] | None = None
    created_at: str
    started_at: str | None = None
    finished_at: str | None = None


class ProjectJobs(BaseModel):
    items: list[JobResponse]
