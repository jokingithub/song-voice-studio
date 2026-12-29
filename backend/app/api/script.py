from __future__ import annotations

import shutil
import tempfile
from contextlib import contextmanager
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, HTTPException, Response, UploadFile
from pydantic import BaseModel

from ..core.script import ScriptConflict, get_media, read_script, save_script
from ..dependencies import ResourcesDep
from ..engines.whisper.engine import ScriptEngine
from ..schemas import JobResponse
from ..schemas.script import (
    ScriptImport, ScriptLines, ScriptRenderRequest, ScriptState, SynthesizeLineRequest, TranscriptionRequest,
    TranslateRequest,
)
from ..services.script_service import prepare_line, prepare_render, run_render, run_synthesis
from ..services.script_text import import_script, subtitles
from ..services.transcription_service import run_transcription, run_translation
from ..services.video_service import run_video_import
from .common import MISSING_RESOURCE, STALE_INPUT, ensure_project, queue_job


router = APIRouter(prefix="/projects/{project_id}", responses=MISSING_RESOURCE)


@contextmanager
def _request_errors():
    try:
        yield
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ScriptConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/script")
def get_script(resources: ResourcesDep, project_id: str) -> ScriptState:
    with _request_errors(), resources.database.connection() as connection:
        connection.execute("BEGIN")
        return read_script(connection, project_id)


@router.put("/script", responses=STALE_INPUT)
def put_script(resources: ResourcesDep, project_id: str, payload: ScriptState) -> ScriptState:
    with _request_errors():
        return save_script(resources.database, project_id, payload)


@router.post("/script/import")
def preview_script(resources: ResourcesDep, project_id: str, payload: ScriptImport) -> ScriptLines:
    ensure_project(resources.database, project_id)
    with _request_errors():
        return import_script(payload.text)


@router.post("/script/subtitles", responses={200: {"content": {"application/x-subrip": {}}}}, response_class=Response)
def export_subtitles(resources: ResourcesDep, project_id: str, payload: ScriptLines) -> Response:
    ensure_project(resources.database, project_id)
    return Response(
        subtitles(payload.lines), media_type="application/x-subrip; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="subtitles.srt"'},
    )


@router.post("/transcription", response_model=JobResponse, status_code=202, responses=STALE_INPUT)
def transcribe(
    resources: ResourcesDep, project_id: str, payload: TranscriptionRequest, background_tasks: BackgroundTasks,
) -> dict:
    with _request_errors(), resources.database.connection() as connection:
        connection.execute("BEGIN")
        artifact = get_media(connection, project_id, payload.artifact_id)
    if not resources.storage.path_for_key(artifact["storage_key"]).is_file():
        raise HTTPException(404, "音频文件不存在")
    return queue_job(
        resources, background_tasks, project_id, "transcription", "whisper", run_transcription,
        ScriptEngine(), payload, artifact,
    )


@router.post("/script/translate", response_model=JobResponse, status_code=202)
def translate(
    resources: ResourcesDep, project_id: str, payload: TranslateRequest, background_tasks: BackgroundTasks,
) -> dict:
    return queue_job(
        resources, background_tasks, project_id, "dubbing", "qwen", run_translation,
        ScriptEngine(), payload, {"source_artifact_id": None},
    )


@router.post("/script/synthesize", response_model=JobResponse, status_code=202, responses=STALE_INPUT)
def synthesize_line(
    resources: ResourcesDep, project_id: str, payload: SynthesizeLineRequest, background_tasks: BackgroundTasks,
) -> dict:
    with _request_errors(), resources.database.connection() as connection:
        connection.execute("BEGIN")
        line, role, prompt = prepare_line(connection, resources.storage, project_id, payload)
        source_id = resources.database._source_id(connection, project_id)
    return queue_job(
        resources, background_tasks, project_id, "dubbing", "cosyvoice", run_synthesis, resources.models.tts,
        payload, {"source_artifact_id": source_id}, line=line, role=role, prompt=prompt,
    )


@router.post("/script/render", response_model=JobResponse, status_code=202, responses=STALE_INPUT)
def render_script(
    resources: ResourcesDep, project_id: str, payload: ScriptRenderRequest, background_tasks: BackgroundTasks,
) -> dict:
    with _request_errors(), resources.database.connection() as connection:
        connection.execute("BEGIN")
        inputs = prepare_render(connection, resources.storage, project_id, payload)
        source_id = resources.database._source_id(connection, project_id)
    return queue_job(
        resources, background_tasks, project_id, "dubbing", "ffmpeg", run_render, None,
        payload, {"source_artifact_id": source_id}, inputs=inputs,
    )


class _StagedVideo(BaseModel):
    path: Path


@router.post("/video", response_model=JobResponse, status_code=202)
def upload_video(
    resources: ResourcesDep, project_id: str, file: UploadFile, background_tasks: BackgroundTasks,
) -> dict:
    ensure_project(resources.database, project_id)
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in {".mp4", ".mkv"}:
        raise HTTPException(422, "请上传 MP4 或 MKV 文件")
    # FastAPI may close UploadFile before the scheduler acquires its lane.
    temporary = tempfile.NamedTemporaryFile(dir=resources.storage.root, prefix="video-", suffix=suffix, delete=False)
    path = Path(temporary.name)
    try:
        with temporary:
            shutil.copyfileobj(file.file, temporary, length=1024 * 1024)
            if not temporary.tell():
                raise HTTPException(422, "视频文件为空")
        job = queue_job(
            resources, background_tasks, project_id, "video", "audio-separator", run_video_import,
            resources.models.separator, _StagedVideo(path=path), {"source_artifact_id": None},
        )
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    background_tasks.add_task(path.unlink, missing_ok=True)
    return job
