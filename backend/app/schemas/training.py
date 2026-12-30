from __future__ import annotations

import re
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator

from .conversion import WorkflowName


Identifier = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class TrainingPrepareRequest(BaseModel):
    artifact_ids: list[Identifier] = Field(min_length=1)
    denoise: bool = True
    dereverb: bool = False
    min_silence_ms: int = Field(default=300, ge=0, le=10_000)
    max_clip_ms: int = Field(default=10_000, ge=350, le=30_000)

    @field_validator("artifact_ids")
    @classmethod
    def unique_recordings(cls, value: list[str]) -> list[str]:
        if len(value) != len(set(value)):
            raise ValueError("训练录音不能重复")
        return value


class TrainingRunRequest(BaseModel):
    prepare_job_id: Identifier
    clip_ids: list[Identifier] = Field(min_length=1)
    epochs: int = Field(default=10, ge=1, le=20_000)
    batch_size: int = Field(default=2, ge=1, le=32)
    save_every: int = Field(default=1, ge=1, le=20_000)
    learning_rate: float = Field(default=1e-4, gt=0, le=0.01)
    resume_job_id: Identifier | None = None
    resume_epoch: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def validate_selection(self) -> TrainingRunRequest:
        if len(self.clip_ids) != len(set(self.clip_ids)):
            raise ValueError("选中的训练切片不能重复")
        if self.resume_epoch is not None and not self.resume_job_id:
            raise ValueError("指定续训轮次时需要原训练任务")
        if self.resume_epoch is not None and self.resume_epoch >= self.epochs:
            raise ValueError("目标轮数必须大于续训轮次")
        return self


class TrainingCheckpoint(BaseModel):
    training_job_id: Identifier
    epoch: int = Field(ge=1)


class TrainingListenRequest(TrainingCheckpoint):
    artifact_id: Identifier


class TrainingExportRequest(TrainingCheckpoint):
    name: WorkflowName

    @field_validator("name")
    @classmethod
    def safe_voice_name(cls, value: str) -> str:
        if re.search(r'[<>:"/\\|?*\x00-\x1f]', value) or value.startswith(".") or value.endswith("."):
            raise ValueError("请输入有效的音色名称")
        if re.fullmatch(r"(con|prn|aux|nul|com\d|lpt\d)(\..*)?", value, re.I):
            raise ValueError("该名称为系统保留名")
        return value
