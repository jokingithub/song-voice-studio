from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from pathlib import Path

from ..audio.video import mux_video
from ..audio.video_mix import Take, render_audio
from ..core.database import Database, utc_now
from ..core.script import ScriptConflict, check_revision, get_media, read_script
from ..core.storage import Storage
from ..engines.cosyvoice.engine import CosyVoiceEngine
from ..schemas.script import ScriptLine, ScriptRenderRequest, ScriptRole, ScriptState, SynthesizeLineRequest
from ..schemas.tts import TtsRequest
from .script_text import subtitles
from .video_service import describe_media


def _media_path(storage: Storage, artifact: dict) -> Path:
    path = storage.path_for_key(artifact["storage_key"])
    if not path.is_file():
        raise LookupError(f"素材文件不存在，{artifact['filename']}")
    return path


def prepare_line(
    connection: sqlite3.Connection, storage: Storage, project_id: str, request: SynthesizeLineRequest,
) -> tuple[ScriptLine, ScriptRole, Path]:
    document = read_script(connection, project_id, request.revision)
    line = next((line for line in document.lines if line.id == request.line_id), None)
    if not line:
        raise LookupError("台词不存在")
    role = next((role for role in document.roles if role.name == line.speaker), None)
    if not role:
        raise ScriptConflict(f"请先为 {line.speaker} 分配参考音色并保存")
    prompt = get_media(connection, project_id, role.prompt_artifact_id)
    return line, role, _media_path(storage, prompt)


def run_synthesis(
    database: Database, storage: Storage, engine: CosyVoiceEngine, project_id: str, job_id: str, request_data: dict,
    *, line: ScriptLine, role: ScriptRole, prompt: Path,
) -> None:
    database.update_job(
        job_id, status="running", stage="synthesizing", progress=10, started_at=utc_now(), message=f"正在合成 {role.name} 的台词",
    )
    mode = "cross_lingual"
    if role.instruction:
        mode = "instruct"
    elif role.prompt_text:
        mode = "zero_shot"
    request = TtsRequest(
        text=line.speech, mode=mode, prompt_artifact_id=role.prompt_artifact_id, prompt_text=role.prompt_text,
        instruction=role.instruction, speed=role.speed,
    )
    directory = storage.project_dir(project_id) / "dubbing" / job_id
    directory.mkdir(parents=True)
    output = engine.synthesize(
        output_dir=directory, prompt_audio=prompt, **request.model_dump(exclude={"prompt_artifact_id"}),
    )
    audio = storage.describe_file(output, project_id=project_id, kind="processed", filename=f"take_{job_id}.wav")
    duration = audio["duration_ms"]
    if not duration:
        raise ValueError("生成的台词音频无有效时长")
    database.complete_job(
        job_id, {"audio_artifact_id": audio}, "台词合成完成",
        metrics={"line_id": line.id, "duration_ms": duration, "overrun_ms": max(0, duration - line.duration_ms)},
        validate=lambda conn: check_revision(conn, project_id, request_data["revision"]),
    )


@dataclass(frozen=True)
class RenderInputs:
    document: ScriptState
    takes: list[Take]
    background: Path | None
    video: Path | None
    duration_ms: int | None


def prepare_render(
    connection: sqlite3.Connection, storage: Storage, project_id: str, request: ScriptRenderRequest,
) -> RenderInputs:
    document = read_script(connection, project_id, request.revision)
    if not any(line.selected_artifact_id for line in document.lines):
        raise ScriptConflict("请至少为一句台词选择配音版本并保存")
    video = None
    duration = None
    if request.include_video:
        if not document.video_artifact_id:
            raise ScriptConflict("请先导入视频并保存台本")
        artifact = get_media(connection, project_id, document.video_artifact_id, video=True)
        video = _media_path(storage, artifact)
        duration = artifact["duration_ms"]
        if not duration or any(line.end_ms > duration for line in document.lines):
            raise ValueError("台词时间超出了视频范围，请调整时间码")
    background = None
    if document.background_artifact_id:
        background = _media_path(storage, get_media(connection, project_id, document.background_artifact_id))
    takes = []
    for line in document.lines:
        if not line.selected_artifact_id:
            continue
        audio = get_media(connection, project_id, line.selected_artifact_id)
        takes.append(Take(line.id, _media_path(storage, audio), line.start_ms, line.duration_ms, audio["duration_ms"]))
    return RenderInputs(document, takes, background, video, duration)


def run_render(
    database: Database, storage: Storage, engine: None, project_id: str, job_id: str, request_data: dict,
    *, inputs: RenderInputs,
) -> None:
    request = ScriptRenderRequest.model_validate(request_data)
    database.update_job(
        job_id, status="running", stage="rendering", progress=10, started_at=utc_now(), message="正在对齐对白与背景声",
    )
    directory = storage.project_dir(project_id) / "dubbing" / job_id
    directory.mkdir(parents=True)
    subtitle = directory / "subtitles.srt"
    subtitle.write_text(subtitles(inputs.document.lines), encoding="utf-8", newline="\n")
    audio = directory / "dubbed.wav"
    render_audio(
        inputs.takes, audio, align=request.align, background=inputs.background, background_gain_db=request.background_gain_db,
        video_duration_ms=inputs.duration_ms, script_duration_ms=max(line.end_ms for line in inputs.document.lines),
    )
    outputs = {
        "audio_artifact_id": storage.describe_file(audio, project_id=project_id, kind="processed"),
        "subtitle_artifact_id": describe_media(storage, subtitle),
    }
    if inputs.video and inputs.duration_ms:
        database.update_job(job_id, progress=85, message="正在封装配音视频与字幕")
        output = directory / f"dubbed{inputs.video.suffix}"
        mux_video(inputs.video, audio, subtitle, output, inputs.duration_ms)
        outputs["video_artifact_id"] = describe_media(storage, output, inputs.duration_ms)
    overruns = [
        {"line_id": take.line_id, "overrun_ms": take.duration_ms - take.slot_ms}
        for take in inputs.takes if take.duration_ms > take.slot_ms
    ]
    database.complete_job(
        job_id, outputs, "配音渲染完成", metrics={"video_artifact_id": None, "overruns": overruns},
        validate=lambda conn: check_revision(conn, project_id, request.revision),
    )
