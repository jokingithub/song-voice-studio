from __future__ import annotations

from pydantic import BaseModel, Field, model_validator

from .conversion import ConversionSettings


class EditPreviewRequest(BaseModel):
    base_artifact_id: str = Field(min_length=1)
    vocal_artifact_id: str = Field(min_length=1)
    segment_start_ms: int = Field(ge=0)
    segment_end_ms: int = Field(ge=100)
    crossfade_ms: int = Field(default=30, ge=0, le=500)
    conversion: ConversionSettings

    @model_validator(mode="after")
    def validate_selection(self) -> EditPreviewRequest:
        duration = self.segment_end_ms - self.segment_start_ms
        if not 100 <= duration <= 60000:
            raise ValueError("局部重做选段长度必须在 100 至 60000 毫秒之间")
        if self.crossfade_ms * 2 > duration:
            raise ValueError("交叉淡化时长不能超过选段长度的一半")
        return self
