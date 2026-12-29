from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator


WorkflowName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class ConversionSettings(BaseModel):
    engine: Literal["seedvc", "rvc"]
    voice_model_id: str | None = None
    index_model_id: str | None = None
    reference_artifact_id: str | None = None
    f0_method: str | None = None
    pitch_shift: int = Field(default=0, ge=-24, le=24)
    index_rate: float = Field(default=0.0, ge=0.0, le=1.0)
    protect: float = Field(default=0.5, ge=0.0, le=1.0)
    diffusion_steps: int = Field(default=30, ge=1, le=200)
    length_adjust: float = Field(default=1.0, ge=0.5, le=2.0)
    inference_cfg_rate: float = Field(default=0.7, ge=0.0, le=2.0)
    f0_condition: bool = False
    auto_f0_adjust: bool = False
    use_index: bool = True

    @model_validator(mode="after")
    def apply_rvc_index_choice(self) -> "ConversionSettings":
        if self.engine == "rvc" and not self.use_index:
            self.index_model_id = None
            self.index_rate = 0.0
        return self


class NamedConversion(BaseModel):
    name: WorkflowName
    conversion: ConversionSettings


class ConversionRequest(ConversionSettings):
    engine: Literal["seedvc", "rvc"] = "seedvc"
    vocal_artifact_id: str = Field(min_length=1)


class ConversionPreviewRequest(ConversionRequest):
    instrumental_artifact_id: str | None = Field(default=None, min_length=1)
    instrumental_pitch_shift: int | None = Field(default=None, ge=-24, le=24)
    segment_start_ms: int = Field(default=0, ge=0)
    segment_end_ms: int = Field(default=15000, ge=1000)

    @model_validator(mode="after")
    def validate_segment_range(self) -> "ConversionPreviewRequest":
        if self.instrumental_pitch_shift is None:
            self.instrumental_pitch_shift = self.pitch_shift if self.pitch_shift % 12 else 0
        if self.segment_end_ms <= self.segment_start_ms:
            raise ValueError("segment_end_ms must be greater than segment_start_ms")
        if self.segment_end_ms - self.segment_start_ms > 60000:
            raise ValueError("Preview segment duration cannot exceed 60000 ms (60 seconds)")
        return self
