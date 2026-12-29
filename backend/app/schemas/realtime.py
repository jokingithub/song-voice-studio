from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator


class RealtimeStartRequest(BaseModel):
    """Parameters negotiated before a Seed-VC streaming session starts."""

    type: Literal["start"] = "start"
    reference_artifact_id: str = Field(min_length=1)
    voice_model_id: str | None = None
    sample_rate: int = Field(default=16000, ge=8000, le=96000)
    channels: Literal[1] = 1
    block_ms: int = Field(default=180, ge=80, le=400)
    crossfade_ms: int = Field(default=40, ge=20, le=120)
    diffusion_steps: int = Field(default=6, ge=1, le=50)
    inference_cfg_rate: float = Field(default=0.7, ge=0.0, le=2.0)
    max_prompt_length: float = Field(default=3.0, ge=1.0, le=15.0)
    extra_context_ms: int = Field(default=2500, ge=500, le=6000)
    extra_model_context_ms: int = Field(default=500, ge=100, le=3000)
    extra_right_ms: int = Field(default=20, ge=0, le=500)
    fp16: bool = True
    adaptive_diffusion: bool = True

    @model_validator(mode="after")
    def validate_stream_parameters(self) -> "RealtimeStartRequest":
        if self.block_ms % 20 != 0:
            raise ValueError("block_ms must be a multiple of 20")
        if self.crossfade_ms % 10 != 0:
            raise ValueError("crossfade_ms must be a multiple of 10")
        if self.extra_context_ms <= self.extra_model_context_ms:
            raise ValueError("extra_context_ms must be greater than extra_model_context_ms")
        return self


class RvcRealtimeStartRequest(BaseModel):
    """Parameters negotiated before an RVC streaming session starts."""

    type: Literal["start"] = "start"
    voice_model_id: str = Field(min_length=1)
    index_model_id: str | None = None
    sample_rate: int = Field(default=16000, ge=8000, le=96000)
    channels: Literal[1] = 1
    block_ms: int = Field(default=160, ge=80, le=400)
    crossfade_ms: int = Field(default=40, ge=0, le=120)
    context_ms: int = Field(default=800, ge=400, le=2400)
    right_context_ms: int = Field(default=40, ge=0, le=240)
    f0_method: Literal["rmvpe", "crepe", "harvest", "pm"] = "rmvpe"
    pitch_shift: int = Field(default=0, ge=-24, le=24)
    index_rate: float = Field(default=0.75, ge=0.0, le=1.0)
    protect: float = Field(default=0.33, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def validate_stream_parameters(self) -> "RvcRealtimeStartRequest":
        if self.block_ms % 20 != 0:
            raise ValueError("block_ms must be a multiple of 20")
        if self.crossfade_ms % 10 != 0:
            raise ValueError("crossfade_ms must be a multiple of 10")
        if self.right_context_ms >= self.block_ms:
            raise ValueError("right_context_ms must be shorter than block_ms")
        return self
