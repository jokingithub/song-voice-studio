from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator


class MixSettings(BaseModel):
    instrumental_pitch_shift: int = Field(default=0, ge=-24, le=24)
    vocal_gain_db: float = Field(default=0.0, ge=-24.0, le=24.0)
    instrumental_gain_db: float = Field(default=0.0, ge=-24.0, le=24.0)
    fade_in_ms: int = Field(default=0, ge=0, le=120000)
    fade_out_ms: int = Field(default=0, ge=0, le=120000)
    auto_loudness: bool = False
    format: Literal["wav", "mp3"] = "wav"
    sample_rate: Literal[22050, 44100, 48000] = 44100
    preset: Literal["standard", "natural", "clear", "soft"] = "standard"
    auto_balance: bool | None = None
    music_ducking: bool | None = None
    ducking_db: float | None = Field(default=None, ge=0.0, le=12.0)
    clarity: float | None = Field(default=None, ge=0.0, le=1.0)
    naturalness: float | None = Field(default=None, ge=0.0, le=1.0)


class MixRequest(MixSettings):
    vocal_artifact_id: str = Field(min_length=1)
    instrumental_artifact_id: str = Field(min_length=1)
    original_vocal_artifact_id: str | None = Field(default=None, min_length=1)


class MixPreviewRequest(MixRequest):
    segment_start_ms: int = Field(default=0, ge=0)
    segment_end_ms: int = Field(default=15000, ge=1000)

    @model_validator(mode="after")
    def validate_segment_range(self) -> "MixPreviewRequest":
        if self.segment_end_ms <= self.segment_start_ms:
            raise ValueError("segment_end_ms must be greater than segment_start_ms")
        if self.segment_end_ms - self.segment_start_ms > 60000:
            raise ValueError("Mix preview duration cannot exceed 60000 ms (60 seconds)")
        return self
