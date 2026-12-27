from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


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
    id: str
    project_id: str
    kind: Literal["source", "reference", "vocals", "instrumental", "converted_vocal", "mix", "preview", "tts", "model"]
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


class JobResponse(BaseModel):
    id: str
    project_id: str
    type: Literal["separation", "voice_conversion", "tts", "alignment", "mixing", "export"]
    status: Literal["queued", "running", "completed", "failed", "cancelled"]
    stage: Literal["validating", "separating", "converting", "synthesizing", "aligning", "mixing", "exporting"]
    engine: str | None = None
    progress: int = Field(ge=0, le=100)
    message: str | None = None
    error_code: str | None = None
    error_message: str | None = None
    metrics: dict[str, Any] | None = None
    created_at: str
    started_at: str | None = None
    finished_at: str | None = None


class SeparationRequest(BaseModel):
    model_id: str = Field(default="bs-roformer", min_length=1)
    preset: str = Field(default="vocal_quality", min_length=1)
    denoise: bool = False
    dereverb: bool = False


class ConversionRequest(BaseModel):
    engine: Literal["seedvc", "rvc"] = "seedvc"
    vocal_artifact_id: str = Field(min_length=1)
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


class ConversionPreviewRequest(ConversionRequest):
    segment_start_ms: int = Field(default=0, ge=0)
    segment_end_ms: int = Field(default=15000, ge=1000)

    @model_validator(mode="after")
    def validate_segment_range(self) -> "ConversionPreviewRequest":
        if self.segment_end_ms <= self.segment_start_ms:
            raise ValueError("segment_end_ms must be greater than segment_start_ms")
        if self.segment_end_ms - self.segment_start_ms > 60000:
            raise ValueError("Preview segment duration cannot exceed 60000 ms (60 seconds)")
        return self


class TtsRequest(BaseModel):
    model_id: str = Field(default="cosyvoice3-fun-0.5b", min_length=1)
    text: str = Field(min_length=1, max_length=10000)
    mode: Literal["zero_shot", "cross_lingual", "instruct"] = "zero_shot"
    prompt_artifact_id: str | None = None
    prompt_text: str | None = Field(default=None, max_length=2000)
    instruction: str | None = Field(default=None, max_length=2000)
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    seed: int | None = Field(default=None, ge=0, le=2_147_483_647)
    fp16: bool = True
    text_frontend: bool = False

    @model_validator(mode="after")
    def validate_prompt(self) -> "TtsRequest":
        if not self.prompt_artifact_id:
            raise ValueError("prompt_artifact_id is required for CosyVoice synthesis")
        if self.mode == "zero_shot" and not (self.prompt_text or "").strip():
            raise ValueError("prompt_text is required for zero_shot mode")
        if self.mode == "instruct" and not (self.instruction or "").strip():
            raise ValueError("instruction is required for instruct mode")
        return self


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


class MixRequest(BaseModel):
    vocal_artifact_id: str = Field(min_length=1)
    instrumental_artifact_id: str = Field(min_length=1)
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
