from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class StudioInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    artifact_id: str = Field(min_length=1)


class StudioRange(StudioInput):
    start_ms: int = Field(default=0, ge=0)
    end_ms: int | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def valid_range(self) -> StudioRange:
        if self.end_ms is not None and self.end_ms <= self.start_ms:
            raise ValueError("选段终点必须大于起点")
        return self


class AnalysisRequest(StudioRange):
    compare_artifact_id: str | None = Field(default=None, min_length=1)


class RestorationRequest(StudioRange):
    denoise: bool = True
    dereverb: bool = False
    hum_hz: Literal[0, 50, 60] = 0
    deess: bool = False
    deplosive: bool = False
    enhance: bool = False
    target_lufs: float | None = Field(default=None, ge=-36, le=-8)
    super_resolution: bool = False


class StemsRequest(StudioInput):
    mode: Literal["all", "band", "vocals"] = "all"


class SlicesRequest(StudioInput):
    threshold_db: float = Field(default=-40, ge=-100, le=0)
    min_silence_ms: int = Field(default=300, ge=10, le=60000)
    min_clip_ms: int = Field(default=250, ge=10, le=600000)
    padding_ms: int = Field(default=50, ge=0, le=30000)
    max_clip_ms: int = Field(default=30000, ge=10, le=600000)

    @model_validator(mode="after")
    def valid_duration(self) -> SlicesRequest:
        if self.min_clip_ms > self.max_clip_ms:
            raise ValueError("切片最短时长必须小于或等于最长时长")
        return self
