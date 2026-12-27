from __future__ import annotations

import logging
import os
import re
import shutil
import threading
from pathlib import Path
from typing import Any

from .settings import DEFAULT_UVR5_MODEL, RUNTIME_ROOT


SUPPORTED_MODEL_SUFFIXES = {".ckpt", ".onnx"}


class AudioSeparatorUnavailable(RuntimeError):
    pass


class AudioSeparatorEngine:
    MODEL_DEFINITIONS = {
        "bs-roformer": {
            "name": "BS-RoFormer",
            "version": "model_bs_roformer_ep_317_sdr_12.9755",
            "sample_rate": 44100,
            "files": (
                "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
                "model_bs_roformer_ep_317_sdr_12.9755.yaml",
            ),
        },
        "uvr-mdx-net-inst-hq-5": {
            "name": "UVR-MDX-NET-Inst_HQ_5",
            "version": "UVR-MDX-NET-Inst_HQ_5",
            "sample_rate": 44100,
            "files": ("UVR-MDX-NET-Inst_HQ_5.onnx",),
        },
    }
    MODEL_DOWNLOADS = {
        "bs-roformer": {
            "source": "huggingface",
            "repo_id": "lj1995/VoiceConversionWebUI",
            "size_bytes": 319_822_958,
            "files": (
                {
                    "filename": "pymss_weights/model_bs_roformer_ep_317_sdr_12.9755.ckpt",
                    "target": "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
                },
                {
                    "filename": "pymss_weights/model_bs_roformer_ep_317_sdr_12.9755.yaml",
                    "target": "model_bs_roformer_ep_317_sdr_12.9755.yaml",
                },
            ),
        },
        "uvr-mdx-net-inst-hq-5": {
            "source": "huggingface",
            "repo_id": "LeeAeron/uvr_mdx-net",
            "size_bytes": 59_074_342,
            "files": (
                {
                    "filename": "UVR-MDX-NET-Inst_HQ_5.onnx",
                    "target": "UVR-MDX-NET-Inst_HQ_5.onnx",
                },
            ),
        },
    }

    def __init__(self, model_dir: Path) -> None:
        self.model_dir = model_dir.resolve()
        self.model_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()

    def resolve_model(self, model_id: str) -> Path:
        normalized = model_id.strip().lower()
        aliases = {
            "bs-roformer": DEFAULT_UVR5_MODEL,
            "bs_roformer": DEFAULT_UVR5_MODEL,
            "uvr5:bs-roformer": DEFAULT_UVR5_MODEL,
            "uvr-mdx-net-inst-hq-5": "UVR-MDX-NET-Inst_HQ_5.onnx",
            "uvr-mdx-net-inst-hq5": "UVR-MDX-NET-Inst_HQ_5.onnx",
            "uvr5:uvr-mdx-net-inst-hq-5": "UVR-MDX-NET-Inst_HQ_5.onnx",
            "uvr5:uvr-mdx-net-inst-hq5": "UVR-MDX-NET-Inst_HQ_5.onnx",
        }
        requested = aliases.get(normalized, Path(model_id).name)

        for candidate in self.model_dir.rglob(requested):
            if candidate.is_file() and candidate.suffix.lower() in SUPPORTED_MODEL_SUFFIXES:
                return candidate.resolve()

        raise FileNotFoundError(f"UVR5 model not found: {model_id}")

    def list_models(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        model_paths = list(self.model_dir.glob("*.ckpt")) + list(self.model_dir.glob("*.onnx"))
        for model_path in sorted(model_paths):
            config_path = model_path.with_suffix(".yaml")
            if model_path.suffix.lower() == ".ckpt" and not config_path.exists():
                continue
            files = [model_path.name]
            size_bytes = model_path.stat().st_size
            if config_path.exists():
                files.append(config_path.name)
                size_bytes += config_path.stat().st_size
            model_id = "bs-roformer" if model_path.name == DEFAULT_UVR5_MODEL else model_path.stem.lower().replace("_", "-")
            items.append(
                {
                    "id": model_id,
                    "engine": "uvr5",
                    "name": "BS-RoFormer" if model_path.name == DEFAULT_UVR5_MODEL else model_path.stem,
                    "version": model_path.stem,
                    "status": "ready",
                    "tasks": ["vocals_separation"],
                    "sample_rate": 44100,
                    "requires_reference_audio": False,
                    "size_bytes": size_bytes,
                    "files": files,
                }
            )
        return items

    def catalog_models(self) -> list[dict[str, Any]]:
        installed = {item["id"]: item for item in self.list_models()}
        items: list[dict[str, Any]] = []
        for model_id, definition in self.MODEL_DEFINITIONS.items():
            download = self.MODEL_DOWNLOADS.get(model_id)
            item = dict(installed.get(model_id, {}))
            if not item:
                item = {
                    "id": model_id,
                    "engine": "uvr5",
                    "name": definition["name"],
                    "version": definition["version"],
                    "status": "available",
                    "tasks": ["vocals_separation"],
                    "sample_rate": definition["sample_rate"],
                    "requires_reference_audio": False,
                    "size_bytes": download["size_bytes"] if download else None,
                    "files": list(definition["files"]),
                }
            item["downloadable"] = bool(download)
            item["download_source"] = download["source"] if download else None
            item["download_sources"] = [download["source"]] if download else []
            item["download_size_bytes"] = download["size_bytes"] if download else None
            items.append(item)
        return items

    def download_model(self, model_id: str, progress_callback: Any | None = None) -> dict[str, Any]:
        download = self.MODEL_DOWNLOADS.get(model_id)
        if not download:
            raise FileNotFoundError(f"UVR5 model has no configured download source: {model_id}")
        try:
            from huggingface_hub import hf_hub_download
        except ImportError as exc:
            raise RuntimeError("Hugging Face Hub SDK is not installed in the backend environment") from exc

        temporary_root = self.model_dir / ".hf_downloads" / model_id
        temporary_root.mkdir(parents=True, exist_ok=True)
        try:
            total_files = len(download["files"])
            for index, file_info in enumerate(download["files"]):
                if progress_callback:
                    progress_callback(round(index / total_files * 100, 1))
                downloaded = hf_hub_download(
                    repo_id=download["repo_id"],
                    filename=file_info["filename"],
                    local_dir=str(temporary_root),
                )
                target = self.model_dir / file_info["target"]
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(downloaded, target)
                if progress_callback:
                    progress_callback(round((index + 1) / total_files * 100, 1))
        finally:
            shutil.rmtree(temporary_root, ignore_errors=True)

        item = next((model for model in self.catalog_models() if model["id"] == model_id), None)
        if not item or item.get("status") != "ready":
            raise RuntimeError(f"UVR5 model download completed but required files are still missing: {model_id}")
        return item

    def separate(
        self,
        input_path: Path,
        output_dir: Path,
        *,
        model_id: str,
        denoise: bool,
        dereverb: bool,
    ) -> dict[str, Path]:
        if not input_path.is_file():
            raise FileNotFoundError(f"Source audio not found: {input_path}")

        model_path = self.resolve_model(model_id)
        yaml_path = model_path.with_suffix(".yaml")
        if model_path.suffix.lower() == ".ckpt" and not yaml_path.is_file():
            raise FileNotFoundError(f"Model config not found: {yaml_path}")

        try:
            from audio_separator.separator import Separator
        except ImportError as exc:
            raise AudioSeparatorUnavailable(
                "audio-separator is not installed. Install backend/requirements.txt before running separation."
            ) from exc

        self._ensure_ffmpeg()

        output_dir.mkdir(parents=True, exist_ok=True)
        separator_input, original_duration, temporary_input = self._pad_short_input(input_path, model_path, output_dir)
        stem = input_path.stem
        custom_output_names = {
            "Vocals": str(output_dir / f"{stem}_vocals"),
            "Instrumental": str(output_dir / f"{stem}_instrumental"),
        }

        logging.getLogger(__name__).info(
            "Starting audio separation with model=%s denoise=%s dereverb=%s",
            model_path.name,
            denoise,
            dereverb,
        )
        try:
            import torch

            use_autocast = bool(torch.cuda.is_available())
        except Exception:
            use_autocast = False

        try:
            with self._lock:
                separator = Separator(
                    model_file_dir=str(self.model_dir),
                    output_dir=str(output_dir),
                    output_format="WAV",
                    sample_rate=44100,
                    use_soundfile=True,
                    use_autocast=use_autocast,
                    mdx_params={
                        "hop_length": 1024,
                        "segment_size": 256,
                        "overlap": 0.25,
                        "batch_size": 1,
                        "enable_denoise": denoise,
                    },
                )
                separator.load_model(model_filename=model_path.name)
                output_files = separator.separate(str(separator_input), custom_output_names=custom_output_names)
        finally:
            if temporary_input and temporary_input.exists():
                temporary_input.unlink()

        resolved_outputs = [
            Path(path).resolve() if Path(path).is_absolute() else (output_dir / path).resolve()
            for path in output_files
        ]
        if original_duration is not None:
            self._trim_outputs(resolved_outputs, original_duration)
        outputs = {path.stem.lower(): path for path in resolved_outputs if path.is_file()}

        vocals = next((path for name, path in outputs.items() if "vocal" in name), None)
        instrumental = next(
            (path for name, path in outputs.items() if "instrumental" in name or "accompaniment" in name),
            None,
        )
        if not vocals or not instrumental:
            names = ", ".join(str(path) for path in resolved_outputs)
            raise RuntimeError(f"audio-separator did not produce vocals and instrumental outputs: {names}")
        return {"vocals": vocals, "instrumental": instrumental}

    @staticmethod
    def _ensure_ffmpeg() -> None:
        if shutil.which("ffmpeg"):
            return
        try:
            import imageio_ffmpeg

            ffmpeg_path = Path(imageio_ffmpeg.get_ffmpeg_exe()).resolve()
        except Exception as exc:
            raise AudioSeparatorUnavailable(
                "FFmpeg is required by audio-separator. Install backend/requirements.txt to provide it."
            ) from exc

        bundled_dir = RUNTIME_ROOT / "tools"
        bundled_dir.mkdir(parents=True, exist_ok=True)
        bundled_ffmpeg = bundled_dir / "ffmpeg.exe"
        if not bundled_ffmpeg.exists() or bundled_ffmpeg.stat().st_size != ffmpeg_path.stat().st_size:
            import shutil as file_shutil

            file_shutil.copy2(ffmpeg_path, bundled_ffmpeg)
        os.environ["PATH"] = f"{bundled_dir}{os.pathsep}{os.environ.get('PATH', '')}"

    @staticmethod
    def _pad_short_input(input_path: Path, model_path: Path, output_dir: Path) -> tuple[Path, float | None, Path | None]:
        if model_path.suffix.lower() != ".ckpt":
            return input_path, None, None
        try:
            import numpy as np
            import soundfile as sf

            config_text = model_path.with_suffix(".yaml").read_text(encoding="utf-8")
            match = re.search(r"^\s*chunk_size:\s*(\d+)", config_text, re.MULTILINE)
            chunk_size = int(match.group(1)) if match else 0
            audio, sample_rate = sf.read(str(input_path), always_2d=True)
        except Exception:
            return input_path, None, None

        if chunk_size <= 0 or audio.shape[0] >= chunk_size:
            return input_path, None, None

        padded = np.zeros((chunk_size, audio.shape[1]), dtype=audio.dtype)
        padded[: audio.shape[0]] = audio
        temporary_input = output_dir / f".{input_path.stem}_padded.wav"
        subtype = sf.info(str(input_path)).subtype
        sf.write(str(temporary_input), padded, sample_rate, subtype=subtype)
        return temporary_input, audio.shape[0] / sample_rate, temporary_input

    @staticmethod
    def _trim_outputs(output_paths: list[Path], duration_seconds: float) -> None:
        import soundfile as sf

        for path in output_paths:
            if not path.is_file():
                continue
            info = sf.info(str(path))
            expected_frames = min(info.frames, round(duration_seconds * info.samplerate))
            if expected_frames >= info.frames:
                continue
            audio, sample_rate = sf.read(str(path), start=0, stop=expected_frames, always_2d=True)
            sf.write(str(path), audio, sample_rate, subtype=info.subtype)
