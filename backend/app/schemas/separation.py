from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class SeparationRequest(BaseModel):
    model_id: str = Field(default="bs-roformer", min_length=1)
    preset: Literal["vocal_quality", "fast_preview", "karaoke_clean"] = "vocal_quality"
    denoise: bool = False
    dereverb: bool = False
