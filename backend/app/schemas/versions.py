from __future__ import annotations

from pydantic import BaseModel, Field

from .conversion import NamedConversion, WorkflowName
from .mixing import MixSettings


class PresetInput(NamedConversion):
    mix: MixSettings = Field(default_factory=MixSettings)


class Preset(PresetInput):
    id: str
    created_at: str


class PresetList(BaseModel):
    items: list[Preset]


class SongVersionInput(PresetInput):
    vocal_artifact_id: str | None = Field(default=None, min_length=1)


class SongVersion(Preset):
    project_id: str
    source_artifact_id: str
    vocal_artifact_id: str
    parent_version_id: str | None


class SongVersionList(BaseModel):
    items: list[SongVersion]
    active_version_id: str | None


class ApplyEditRequest(BaseModel):
    name: WorkflowName = "局部重做"
    mix: MixSettings | None = None
