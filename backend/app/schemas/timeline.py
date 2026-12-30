from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

from .conversion import ConversionSettings


Identifier = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Milliseconds = Annotated[int, Field(ge=0, strict=True)]
Gain = Annotated[float, Field(ge=-96, le=24)]
Midi = Annotated[float, Field(ge=0, le=127)]


class PitchPoint(BaseModel):
    time_ms: Milliseconds
    midi: Midi


class Tuning(BaseModel):
    root: int = Field(default=0, ge=0, le=11)
    scale: Literal["chromatic", "major", "minor"] = "chromatic"
    target_midi: Midi | None = None
    strength: float = Field(default=1, ge=0, le=1)
    curve: list[PitchPoint] = Field(default_factory=list)


class Clip(BaseModel):
    id: Identifier
    artifact_id: Identifier
    start_ms: Milliseconds
    end_ms: Milliseconds
    position_ms: Milliseconds
    gain_db: Gain = 0
    pitch_shift: float = Field(default=0, ge=-24, le=24)
    fade_in_ms: Milliseconds = 0
    fade_out_ms: Milliseconds = 0
    conversion: ConversionSettings | None = None
    tuning: Tuning | None = None

    @property
    def duration_ms(self) -> int:
        return self.end_ms - self.start_ms

    @property
    def stop_ms(self) -> int:
        return self.position_ms + self.duration_ms

    @model_validator(mode="after")
    def validate_range(self) -> Clip:
        if self.duration_ms <= 0:
            raise ValueError("片段终点必须晚于起点")
        if max(self.fade_in_ms, self.fade_out_ms) > self.duration_ms:
            raise ValueError("淡入或淡出时间超过片段时长")
        previous = -1
        for point in self.tuning.curve if self.tuning else []:
            if not previous < point.time_ms <= self.duration_ms:
                raise ValueError("修音曲线的时间必须递增且位于片段内")
            previous = point.time_ms
        return self


class Track(BaseModel):
    id: Identifier
    name: Identifier
    mute: bool = False
    solo: bool = False
    pan: float = Field(default=0, ge=-1, le=1)
    gain_db: Gain = 0
    clips: list[Clip]

    @model_validator(mode="after")
    def unique_clips(self) -> Track:
        if len({clip.id for clip in self.clips}) != len(self.clips):
            raise ValueError("同一轨道的片段 ID 必须唯一")
        return self


class TimelineRevision(BaseModel):
    revision: int = Field(ge=0, strict=True)


class Timeline(TimelineRevision):
    tracks: list[Track]

    @model_validator(mode="after")
    def unique_tracks(self) -> Timeline:
        if len({track.id for track in self.tracks}) != len(self.tracks):
            raise ValueError("轨道 ID 必须唯一")
        return self


class TimelineRender(TimelineRevision):
    preview: bool = False
    start_ms: Milliseconds = 0
    end_ms: Milliseconds | None = None
    export_stems: bool = True

    @model_validator(mode="after")
    def validate_range(self) -> TimelineRender:
        if self.end_ms is not None and self.end_ms <= self.start_ms:
            raise ValueError("渲染终点必须晚于起点")
        return self
