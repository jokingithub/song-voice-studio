from __future__ import annotations

from pydantic import BaseModel, Field, model_validator

from .conversion import NamedConversion


class ComparisonRequest(BaseModel):
    vocal_artifact_id: str = Field(min_length=1)
    instrumental_artifact_id: str | None = Field(default=None, min_length=1)
    segment_start_ms: int = Field(ge=0)
    segment_end_ms: int = Field(ge=1)
    variants: list[NamedConversion] = Field(min_length=2, max_length=8)

    @model_validator(mode="after")
    def validate_segment(self) -> ComparisonRequest:
        if not 0 < self.segment_end_ms - self.segment_start_ms <= 60_000:
            raise ValueError("试听终点必须晚于起点，且选段最长为 60 秒")
        return self
