from __future__ import annotations

import shutil
from contextlib import ExitStack

import numpy as np
import soundfile as sf

from ..core.database import Database, utc_now
from ..core.storage import Storage
from ..schemas.realtime import StartRecording


class SessionRecording:
    """Stream both tracks to disk and publish the aligned pair in one transaction."""

    def __init__(self, database: Database, storage: Storage, request: StartRecording, rate: int) -> None:
        self.database = database
        self.storage = storage
        self.project_id = request.project_id
        self.rate = rate
        self.compensation = round(rate * request.compensation_ms / 1000)
        self.frames = 0
        self.job_id = database.create_job(self.project_id, "export", "realtime-recording")["id"]
        self.directory = storage.path_for_key(f"projects/{self.project_id}/recordings/{self.job_id}")
        self.files = ExitStack()
        try:
            database.update_job(self.job_id, status="running", stage="exporting", message="实时录音中", started_at=utc_now())
            self.directory.mkdir(parents=True, exist_ok=False)
            self.raw = self._open("raw")
            self.processed = self._open("processed")
        except Exception as exc:
            self.abort(exc)
            raise

    def _open(self, name: str) -> sf.SoundFile:
        return self.files.enter_context(sf.SoundFile(
            self.directory / f"{name}.wav", mode="w", samplerate=self.rate, channels=1, subtype="FLOAT",
        ))

    def write(self, raw: bytes, processed: bytes) -> None:
        if not raw or len(raw) != len(processed):
            raise ValueError("录制双轨帧长不匹配")
        self.raw.write(np.frombuffer(raw, dtype="<f4"))
        if self.frames == 0 and self.compensation < 0:
            self.processed.write(np.zeros(-self.compensation, dtype="float32"))
        skip = max(0, self.compensation - self.frames)
        self.processed.write(np.frombuffer(processed, dtype="<f4")[skip:])
        self.frames += len(raw) // 4

    def abort(self, error: Exception) -> None:
        self.files.close()
        shutil.rmtree(self.directory, ignore_errors=True)
        self.database.update_job(
            self.job_id, status="failed", message="录制失败", error_message=str(error),
            error_code="RECORD_FAILED", finished_at=utc_now(),
        )

    def finish(self) -> dict:
        try:
            if not self.frames:
                raise ValueError("尚未收到音频帧，请重试录制")
            remaining = self.frames - self.processed.tell()
            if remaining > 0:
                self.processed.write(np.zeros(remaining, dtype="float32"))
            if remaining < 0:
                self.processed.truncate(self.frames)
            self.files.close()
            outputs = {
                f"{name}_artifact_id": self.storage.describe_file(
                    self.directory / f"{name}.wav", project_id=self.project_id, kind="recording",
                ) for name in ["raw", "processed"]
            }
            self.database.complete_job(self.job_id, outputs, "双轨已保存", metrics={
                "duration_ms": round(self.frames * 1000 / self.rate),
                "compensation_ms": round(self.compensation * 1000 / self.rate),
            })
        except Exception as exc:
            self.abort(exc)
            raise
        job = self.database.get_job(self.job_id)
        if not job or job["status"] != "completed":
            shutil.rmtree(self.directory, ignore_errors=True)
            raise ValueError("录制已取消或项目源音频已替换")
        return {"type": "recorded", **job["metrics"]}
