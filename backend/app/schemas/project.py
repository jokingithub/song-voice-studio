from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


ProjectMode = Literal["song_conversion", "realtime_conversion", "text_dubbing"]


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    mode: ProjectMode = "song_conversion"


class ProjectResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    mode: str
    status: str
    created_at: str


class ArtifactResponse(BaseModel):
    conversion: dict[str, Any] | None = None
    id: str
    project_id: str
    source_artifact_id: str | None = None
    kind: Literal[
        "source", "reference", "vocals", "instrumental", "converted_vocal", "mix", "preview", "tts", "model",
        "processed", "stem", "slice", "video", "subtitle", "recording",
    ]
    filename: str
    media_type: str
    storage_key: str
    download_url: str | None = None
    duration_ms: int | None = None
    sample_rate: int | None = None
    channels: int | None = None
    size_bytes: int | None = None
    sha256: str | None = None
    created_at: str
