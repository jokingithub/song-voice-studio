from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator

from .conversion import ConversionSettings
from .mixing import MixSettings
from .separation import SeparationRequest


BatchStatus = Literal["queued", "running", "completed", "failed", "cancelled"]


class BatchItemInput(BaseModel):
    project_id: str = Field(min_length=1)
    source_artifact_id: str = Field(min_length=1)
    separation: SeparationRequest = Field(default_factory=SeparationRequest)
    conversion: ConversionSettings | None = None
    mix: MixSettings | None = None


class BatchRequest(BaseModel):
    items: list[BatchItemInput] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def distinct_projects(self) -> BatchRequest:
        if len({item.project_id for item in self.items}) != len(self.items):
            raise ValueError("同一个批次中的每个文件需要独立的项目")
        return self


class BatchItem(BaseModel):
    id: str
    project_id: str
    source_artifact_id: str
    filename: str
    status: BatchStatus
    stage: Literal["separation", "conversion", "mixing"]
    progress: int = Field(ge=0, le=100)
    job_id: str | None
    error_message: str | None
    output_artifact_id: str | None
    output_path: str | None


class Batch(BaseModel):
    id: str
    created_at: str
    status: BatchStatus
    items: list[BatchItem]


class BatchList(BaseModel):
    items: list[Batch]
