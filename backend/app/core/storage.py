from __future__ import annotations

import hashlib
import json
import logging
import mimetypes
import shutil
import subprocess
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from fastapi import UploadFile
from starlette.concurrency import run_in_threadpool

from .settings import ALLOWED_AUDIO_SUFFIXES, find_ffmpeg_path


class Storage:
    def __init__(self, root: Path) -> None:
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def project_dir(self, project_id: str) -> Path:
        directory = self.root / "projects" / project_id
        directory.mkdir(parents=True, exist_ok=True)
        return directory

    def source_dir(self, project_id: str) -> Path:
        directory = self.project_dir(project_id) / "source"
        directory.mkdir(parents=True, exist_ok=True)
        return directory

    def reference_dir(self, project_id: str) -> Path:
        directory = self.project_dir(project_id) / "reference"
        directory.mkdir(parents=True, exist_ok=True)
        return directory

    def separation_dir(self, project_id: str) -> Path:
        directory = self.project_dir(project_id) / "separation"
        directory.mkdir(parents=True, exist_ok=True)
        return directory

    def conversion_dir(self, project_id: str) -> Path:
        directory = self.project_dir(project_id) / "conversion"
        directory.mkdir(parents=True, exist_ok=True)
        return directory

    def mix_dir(self, project_id: str) -> Path:
        directory = self.project_dir(project_id) / "mix"
        directory.mkdir(parents=True, exist_ok=True)
        return directory

    def preview_dir(self, project_id: str) -> Path:
        directory = self.project_dir(project_id) / "preview"
        directory.mkdir(parents=True, exist_ok=True)
        return directory

    def tts_dir(self, project_id: str) -> Path:
        directory = self.project_dir(project_id) / "tts"
        directory.mkdir(parents=True, exist_ok=True)
        return directory

    @contextmanager
    def stage_project_deletion(self, project_id: str) -> Iterator[Callable[[], None]]:
        """Move the directory inside the DB transaction, then reclaim disk space after commit."""
        projects_root = (self.root / "projects").resolve()
        directory = projects_root / project_id
        if directory.resolve() != directory or directory.parent != projects_root:
            raise ValueError("项目目录无效")
        staged = projects_root / f".removing-{project_id}-{uuid.uuid4().hex}"

        def stage() -> None:
            if directory.is_dir():
                directory.rename(staged)

        try:
            yield stage
        except BaseException:
            if staged.exists():
                staged.rename(directory)
            raise
        if staged.exists():
            try:
                shutil.rmtree(staged)
            except OSError:
                logging.getLogger(__name__).exception("Unable to remove project files at %s", staged)

    def path_for_key(self, storage_key: str) -> Path:
        candidate = (self.root / storage_key).resolve()
        try:
            candidate.relative_to(self.root)
        except ValueError as exc:
            raise ValueError("Storage key points outside the runtime directory") from exc
        return candidate

    def key_for_path(self, path: Path) -> str:
        return path.resolve().relative_to(self.root).as_posix()

    async def save_upload(self, project_id: str, upload: UploadFile, kind: str = "source") -> dict[str, Any]:
        return await run_in_threadpool(self._save_upload, project_id, upload, kind)

    def _save_upload(self, project_id: str, upload: UploadFile, kind: str) -> dict[str, Any]:
        original_name = Path(upload.filename or "source.wav").name
        suffix = Path(original_name).suffix.lower()
        if suffix not in ALLOWED_AUDIO_SUFFIXES:
            allowed = ", ".join(sorted(ALLOWED_AUDIO_SUFFIXES))
            raise ValueError(f"Unsupported audio format. Allowed formats: {allowed}")

        if kind not in {"source", "reference"}:
            raise ValueError(f"Unsupported upload kind: {kind}")
        filename = f"{uuid.uuid4().hex[:12]}_{original_name}"
        destination_dir = self.source_dir(project_id) if kind == "source" else self.reference_dir(project_id)
        destination = destination_dir / filename
        temporary = destination.with_suffix(destination.suffix + ".part")
        digest = hashlib.sha256()
        try:
            with temporary.open("wb") as output:
                while chunk := upload.file.read(1024 * 1024):
                    digest.update(chunk)
                    output.write(chunk)
            values = self.describe_file(
                temporary, project_id=project_id, kind=kind, filename=original_name,
                media_type=mimetypes.guess_type(original_name)[0] or "application/octet-stream",
                checksum=digest.hexdigest(),
            )
            values["storage_key"] = self.key_for_path(destination)
            temporary.replace(destination)
            return values
        finally:
            temporary.unlink(missing_ok=True)

    @staticmethod
    def _probe_audio(path: Path) -> tuple[int | None, int, int] | None:
        # AAC may start with a priming packet. Decode a few packets, not the whole recording.
        probe = shutil.which("ffprobe")
        if not probe:
            return None
        try:
            result = subprocess.run(
                [
                    probe, "-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "a:0",
                    "-read_intervals", "%+#4", "-show_entries",
                    "stream=sample_rate,channels,duration:format=duration:frame=nb_samples", "-of", "json", str(path),
                ],
                capture_output=True, timeout=10, check=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            data = json.loads(result.stdout)
            if not any(frame.get("nb_samples") for frame in data.get("frames", [])):
                return None
            stream = data["streams"][0]
            duration = stream.get("duration") or data.get("format", {}).get("duration")
            duration_ms = round(float(duration) * 1000) if duration else None
            return duration_ms, int(stream["sample_rate"]), int(stream["channels"])
        except (OSError, subprocess.SubprocessError, KeyError, IndexError, ValueError, OverflowError):
            return None

    @staticmethod
    def _can_decode_with_ffmpeg(path: Path) -> bool:
        # Some desktop installations bundle FFmpeg without FFprobe.
        try:
            executable = find_ffmpeg_path()
            if not executable:
                import imageio_ffmpeg

                executable = imageio_ffmpeg.get_ffmpeg_exe()
            check = subprocess.run(
                [executable, "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", str(path),
                 "-map", "0:a:0", "-frames:a", "1", "-ac", "1", "-f", "s16le", "pipe:1"],
                capture_output=True, timeout=10, check=False,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            return check.returncode == 0 and bool(check.stdout)
        except (ImportError, OSError, RuntimeError, subprocess.SubprocessError):
            return False

    def describe_file(
        self,
        path: Path,
        *,
        project_id: str,
        kind: str,
        filename: str | None = None,
        media_type: str | None = None,
        checksum: str | None = None,
    ) -> dict[str, Any]:
        size = path.stat().st_size
        if not size:
            raise ValueError("音频文件为空")
        duration_ms = None
        sample_rate = None
        channels = None
        try:
            import soundfile as sf

            with sf.SoundFile(path) as audio:
                if not audio.frames or not audio.read(1, dtype="float32").size:
                    raise ValueError("音频文件没有有效采样")
                sample_rate = audio.samplerate
                duration_ms = round(audio.frames * 1000 / sample_rate)
                channels = audio.channels
        except (OSError, RuntimeError) as exc:
            metadata = self._probe_audio(path)
            if metadata:
                duration_ms, sample_rate, channels = metadata
            elif not self._can_decode_with_ffmpeg(path):
                raise ValueError("无法解码音频，请检查文件是否完整或转换为 WAV 后重试") from exc

        return {
            "project_id": project_id,
            "kind": kind,
            "filename": filename or path.name,
            "media_type": media_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream",
            "storage_key": self.key_for_path(path),
            "duration_ms": duration_ms,
            "sample_rate": sample_rate,
            "channels": channels,
            "size_bytes": size,
            "sha256": checksum or self.sha256(path),
        }

    @staticmethod
    def sha256(path: Path) -> str:
        digest = hashlib.sha256()
        with path.open("rb") as source:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(chunk)
        return digest.hexdigest()
