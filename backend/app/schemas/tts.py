from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator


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
