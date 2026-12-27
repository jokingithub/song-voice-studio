from __future__ import annotations

import hashlib
import mimetypes
import shutil
import uuid
from pathlib import Path
from typing import Any

from fastapi import UploadFile

from .settings import ALLOWED_AUDIO_SUFFIXES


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

    def delete_project(self, project_id: str) -> None:
        projects_root = (self.root / "projects").resolve()
        directory = (projects_root / project_id).resolve()
        try:
            directory.relative_to(projects_root)
        except ValueError as exc:
            raise ValueError("Project directory points outside the projects directory") from exc
        if directory == projects_root:
            raise ValueError("Project id is required")
        if directory.is_dir():
            shutil.rmtree(directory)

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
        try:
            with temporary.open("wb") as output:
                while chunk := await upload.read(1024 * 1024):
                    output.write(chunk)
            temporary.replace(destination)
        finally:
            if temporary.exists():
                temporary.unlink()

        return self.describe_file(
            destination,
            project_id=project_id,
            kind=kind,
            filename=original_name,
            media_type=upload.content_type or mimetypes.guess_type(original_name)[0] or "application/octet-stream",
        )

    def describe_file(
        self,
        path: Path,
        *,
        project_id: str,
        kind: str,
        filename: str | None = None,
        media_type: str | None = None,
    ) -> dict[str, Any]:
        duration_ms = None
        sample_rate = None
        channels = None
        try:
            import soundfile as sf

            info = sf.info(str(path))
            duration_ms = round(info.duration * 1000)
            sample_rate = info.samplerate
            channels = info.channels
        except Exception:
            pass

        return {
            "project_id": project_id,
            "kind": kind,
            "filename": filename or path.name,
            "media_type": media_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream",
            "storage_key": self.key_for_path(path),
            "duration_ms": duration_ms,
            "sample_rate": sample_rate,
            "channels": channels,
            "size_bytes": path.stat().st_size,
            "sha256": self.sha256(path),
        }

    @staticmethod
    def sha256(path: Path) -> str:
        digest = hashlib.sha256()
        with path.open("rb") as source:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(chunk)
        return digest.hexdigest()
