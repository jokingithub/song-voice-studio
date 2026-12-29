from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


Identifier = Annotated[str, Field(min_length=1, max_length=128)]
Revision = Annotated[int, Field(strict=True, ge=0)]
Milliseconds = Annotated[int, Field(strict=True, ge=0, lt=360_000_000)]


class ScriptModel(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid", allow_inf_nan=False)


class ScriptLine(ScriptModel):
    id: Identifier
    start_ms: Milliseconds
    end_ms: Milliseconds
    speaker: Identifier
    text: str = Field(min_length=1, max_length=10_000)
    translation: str = Field(default="", max_length=10_000)
    versions: list[Identifier] = Field(default_factory=list)
    selected_artifact_id: Identifier | None = None

    @model_validator(mode="after")
    def check_line(self) -> ScriptLine:
        if self.start_ms >= self.end_ms:
            raise ValueError("台词结束时间必须晚于开始时间")
        if len(self.versions) != len(set(self.versions)):
            raise ValueError("同一句台词的配音版本不能重复")
        if self.selected_artifact_id and self.selected_artifact_id not in self.versions:
            raise ValueError("所选配音必须在该句的版本中")
        return self

    @property
    def speech(self) -> str:
        return self.translation or self.text

    @property
    def duration_ms(self) -> int:
        return self.end_ms - self.start_ms


class ScriptRole(ScriptModel):
    name: Identifier
    prompt_artifact_id: Identifier
    prompt_text: str = Field(default="", max_length=2000)
    instruction: str = Field(default="", max_length=2000)
    speed: float = Field(default=1, ge=0.5, le=2)


class ScriptLines(ScriptModel):
    lines: list[ScriptLine] = Field(min_length=1, max_length=10_000)

    @model_validator(mode="after")
    def check_line_ids(self) -> ScriptLines:
        if len(self.lines) != len({line.id for line in self.lines}):
            raise ValueError("台词 ID 不能重复")
        return self


class ScriptState(ScriptLines):
    revision: Revision = 0
    lines: list[ScriptLine] = Field(default_factory=list, max_length=10_000)
    roles: list[ScriptRole] = Field(default_factory=list)
    video_artifact_id: Identifier | None = None
    background_artifact_id: Identifier | None = None

    @model_validator(mode="after")
    def check_roles(self) -> ScriptState:
        if len(self.roles) != len({role.name for role in self.roles}):
            raise ValueError("角色名不能重复")
        return self


class ScriptImport(ScriptModel):
    text: str = Field(min_length=1, max_length=4_000_000)


class TranscriptionRequest(ScriptModel):
    artifact_id: Identifier
    language: str = Field(default="auto", pattern=r"^(auto|[a-z]{2,3})$")
    speakers: int = Field(default=1, strict=True, ge=1, le=32)


class TranslateRequest(ScriptLines):
    target_language: Literal["en", "zh"]
    polish: bool = False


class SynthesizeLineRequest(ScriptModel):
    revision: Revision
    line_id: Identifier


class ScriptRenderRequest(ScriptModel):
    revision: Revision
    include_video: bool = False
    align: bool = True
    background_gain_db: float = Field(default=0, ge=-96, le=24)
