from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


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


RvcPitchShift = Annotated[int, Field(ge=-24, le=24)]


class RvcPitchChange(BaseModel):
    type: Literal["pitch"]
    pitch_shift: RvcPitchShift = Field(strict=True)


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
    pitch_shift: RvcPitchShift = 0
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


Strength = Annotated[float, Field(ge=0, le=1)]
EqGain = Annotated[float, Field(ge=-12, le=12)]


class RealtimeEffects(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    denoise: Strength = 0
    low_db: EqGain = 0
    mid_db: EqGain = 0
    high_db: EqGain = 0
    compression: Strength = 0
    reverb: Strength = 0
    delay: Strength = 0
    space: Strength = 0
    distortion: Strength = 0
    style: Literal["clean", "electronic", "robot", "phone"] = "clean"
    vst_id: str | None = Field(default=None, min_length=1, max_length=128)
    vst_bypass: bool = False


class StartRecording(BaseModel):
    type: Literal["record"]
    project_id: str = Field(min_length=1)
    compensation_ms: int = Field(default=0, ge=-2000, le=2000)


class TuneRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    block_ms: int = Field(ge=80, le=400, multiple_of=20)
    latency_ms: float = Field(ge=0)
    inference_ms: float = Field(ge=0)
    dropped_blocks: int = Field(ge=0)
    buffer_ms: int = Field(ge=0, le=1000)
    gpu_load: float | None = Field(default=None, ge=0, le=100)


class TuneResponse(BaseModel):
    block_ms: int
    buffer_ms: int
    reason: str
