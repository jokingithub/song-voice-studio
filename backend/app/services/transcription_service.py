from __future__ import annotations

import tempfile
import uuid
from pathlib import Path

from ..audio.video import ffmpeg
from ..core.database import Database, utc_now
from ..core.storage import Storage
from ..engines.whisper.engine import ScriptEngine
from ..schemas.script import ScriptLine, TranscriptionRequest, TranslateRequest


def run_transcription(
    database: Database, storage: Storage, engine: ScriptEngine, project_id: str, job_id: str, request_data: dict,
) -> None:
    request = TranscriptionRequest.model_validate(request_data)
    database.update_job(
        job_id, status="running", stage="transcribing", progress=5, started_at=utc_now(), message="正在准备识别音频",
    )
    artifact = database.get_project_artifact(project_id, request.artifact_id)
    if not artifact:
        raise LookupError("转写素材已失效")
    with tempfile.TemporaryDirectory(prefix="song-voice-asr-") as directory:
        audio = Path(directory) / "speech.wav"
        ffmpeg(audio, "-i", str(storage.path_for_key(artifact["storage_key"])), "-ar", "16000", "-ac", "1")
        database.update_job(job_id, progress=15, message="正在本地识别语音与说话人")
        result = engine.transcribe(audio, request.language, request.speakers)
    lines = [ScriptLine(id=uuid.uuid4().hex, **segment) for segment in result["segments"]]
    database.complete_job(job_id, {}, "转写预览完成", metrics={
        "segments": [line.model_dump() for line in lines],
        "text": "\n".join(line.text for line in lines),
        "language": result["language"],
    })


def run_translation(
    database: Database, storage: Storage, engine: ScriptEngine, project_id: str, job_id: str, request_data: dict,
) -> None:
    request = TranslateRequest.model_validate(request_data)
    database.update_job(
        job_id, status="running", stage="transcribing", progress=10, started_at=utc_now(), message="正在本地处理译文",
    )
    texts = [line.speech if request.polish else line.text for line in request.lines]
    translations = engine.translate(texts, request.target_language, request.polish)
    for line, translation in zip(request.lines, translations, strict=True):
        if not translation.strip() or len(translation) > 10_000:
            raise ValueError("译文为空或超过单句长度，请拆分台词后重试")
        line.translation = translation.strip()
    database.complete_job(job_id, {}, "译文预览完成", metrics={"lines": [line.model_dump() for line in request.lines]})
