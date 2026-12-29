from __future__ import annotations

import gc
import logging
import math
import os
import re
import shutil
import sys
import threading
from functools import partial
from pathlib import Path
from typing import Any

from ...model_management.download_utils import staged_download
from ...model_management.importer import publish_files
from ...core.settings import DEFAULT_UVR5_MODEL, RUNTIME_ROOT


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
        self._separator: Any = None
        self._cache_key: tuple | None = None

    def release_model(self) -> None:
        with self._lock:
            self._clear_cache()

    def _clear_cache(self) -> None:
        if self._separator is None:
            return
        self._separator = None
        self._cache_key = None
        gc.collect()
        torch = sys.modules.get("torch")
        if torch and torch.cuda.is_available():
            torch.cuda.empty_cache()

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

        for item in self.list_models():
            if item["id"].lower() == normalized or item["files"][0].lower() == requested.lower():
                return self.model_dir / item["files"][0]
        # Continue accepting legacy file names for manually nested installations.
        if Path(requested).suffix.lower() in SUPPORTED_MODEL_SUFFIXES:
            for candidate in self.model_dir.rglob(requested):
                if any(part.startswith(".") for part in candidate.relative_to(self.model_dir).parts):
                    continue
                if candidate.name.lower() == requested.lower() and candidate.is_file():
                    return candidate.resolve()

        raise FileNotFoundError(f"UVR5 model not found: {model_id}")

    def list_models(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        model_paths = list(self.model_dir.glob("*.ckpt")) + list(self.model_dir.glob("*.onnx"))
        builtin_ids = {value["files"][0].lower(): key for key, value in self.MODEL_DEFINITIONS.items()}
        used_ids = set(self.MODEL_DEFINITIONS)
        for model_path in sorted(model_paths):
            if not model_path.is_file() or model_path.stat().st_size == 0:
                continue
            config_path = model_path.with_suffix(".yaml")
            if model_path.suffix.lower() == ".ckpt" and (not config_path.is_file() or not config_path.stat().st_size):
                continue
            files = [model_path.name]
            size_bytes = model_path.stat().st_size
            if config_path.exists():
                files.append(config_path.name)
                size_bytes += config_path.stat().st_size
            model_id = builtin_ids.get(model_path.name.lower())
            if not model_id:
                model_id = model_path.stem.lower().replace("_", "-")
                if model_id in used_ids:
                    model_id = model_path.name.lower()
            used_ids.add(model_id)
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
        for model_id, model in installed.items():
            if model_id not in self.MODEL_DEFINITIONS:
                items.append({**model, "downloadable": False, "download_sources": []})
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
        pending = {}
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
                pending[staged_download(downloaded, temporary_root)] = self.model_dir / file_info["target"]
                if progress_callback:
                    progress_callback(round((index + 1) / total_files * 100, 1))
            with publish_files(pending):
                item = next((model for model in self.catalog_models() if model["id"] == model_id), None)
                if not item or item.get("status") != "ready":
                    raise RuntimeError(f"UVR5 model download is missing required files: {model_id}")
                return item
        finally:
            shutil.rmtree(temporary_root, ignore_errors=True)

    def separate(
        self,
        input_path: Path,
        output_dir: Path,
        *,
        model_id: str,
        denoise: bool,
        dereverb: bool,
        preset: str = "vocal_quality",
    ) -> dict[str, Path]:
        if not input_path.is_file():
            raise FileNotFoundError(f"Source audio not found: {input_path}")

        model_path = self.resolve_model(model_id)
        yaml_path = model_path.with_suffix(".yaml")
        if model_path.suffix.lower() == ".ckpt" and not yaml_path.is_file():
            raise FileNotFoundError(f"Model config not found: {yaml_path}")

        output_dir = output_dir.resolve()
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
        mdx_denoise = denoise and model_path.suffix.lower() == ".onnx"
        try:
            with self._lock:
                metadata = [path.stat() for path in (model_path, yaml_path) if path.is_file()]
                signature = tuple((stat.st_mtime_ns, stat.st_size) for stat in metadata)
                key = (model_path, signature, preset, mdx_denoise)
                if self._cache_key != key:
                    self._clear_cache()
                    self._separator = self._load_separator(model_path, output_dir, preset, mdx_denoise)
                    self._cache_key = key
                self._separator.output_dir = str(output_dir)
                instance = getattr(self._separator, "model_instance", None)
                if instance is not None:
                    instance.output_dir = str(output_dir)
                    instance.write_audio = partial(self._write_stem, output_dir, instance.sample_rate)
                try:
                    output_files = self._separator.separate(str(separator_input), custom_output_names=custom_output_names)
                except Exception:
                    self._clear_cache()
                    raise
        finally:
            if temporary_input:
                temporary_input.unlink(missing_ok=True)

        resolved_outputs = [
            Path(path).resolve() if Path(path).is_absolute() else (output_dir / path).resolve()
            for path in output_files
        ]
        outputs = {
            path.stem.lower(): path for path in resolved_outputs
            if path.parent == output_dir and path.is_file() and path.stat().st_size
        }
        vocals = outputs.get(f"{stem}_vocals".lower())
        instrumental = outputs.get(f"{stem}_instrumental".lower())
        if not vocals or not instrumental or vocals.samefile(instrumental):
            names = ", ".join(str(path) for path in resolved_outputs)
            raise RuntimeError(f"audio-separator did not produce vocals and instrumental outputs: {names}")
        if original_duration is not None:
            self._trim_outputs([vocals, instrumental], original_duration)
        filter_noise = denoise and not mdx_denoise
        if dereverb or filter_noise:
            self._clean_vocal(vocals, dereverb=dereverb, denoise=filter_noise)
        return {"vocals": vocals, "instrumental": instrumental}

    def _load_separator(self, model_path: Path, output_dir: Path, preset: str, denoise: bool) -> Any:
        try:
            from audio_separator.separator import Separator
        except ImportError as exc:
            raise AudioSeparatorUnavailable(
                "audio-separator is not installed. Install backend/requirements.txt before running separation."
            ) from exc

        self._ensure_ffmpeg()
        yaml_path = model_path.with_suffix(".yaml")

        # Version 0.30.2 limits download_model_files to its remote catalog. Use
        # local files directly and keep the library's YAML/hash metadata loader.
        class LocalSeparator(Separator):
            def download_model_files(self, model_filename):
                model_type = "MDXC" if model_path.suffix.lower() == ".ckpt" else "MDX"
                config = str(yaml_path) if yaml_path.is_file() else None
                return model_filename, model_type, model_path.stem, str(model_path), config

        mdx_overlap, roformer_step = {
            "fast_preview": (0.10, 8),
            "vocal_quality": (0.25, 4),
            "karaoke_clean": (0.50, 2),
        }[preset]
        torch = sys.modules.get("torch")
        separator = LocalSeparator(
            model_file_dir=str(model_path.parent),
            output_dir=str(output_dir),
            output_format="WAV",
            sample_rate=44100,
            use_soundfile=True,
            use_autocast=bool(torch and torch.cuda.is_available()),
            mdx_params={
                "hop_length": 1024, "segment_size": 256, "overlap": mdx_overlap,
                "batch_size": 1, "enable_denoise": denoise,
            },
            mdxc_params={
                "segment_size": 256, "override_model_segment_size": False,
                "batch_size": 1, "overlap": roformer_step, "pitch_shift": 0,
            },
        )
        separator.load_model(model_filename=model_path.name)
        return separator

    @staticmethod
    def _write_stem(output_dir: Path, sample_rate: int, stem_path: str, stem_source: Any) -> None:
        # audio-separator 0.30.2 flattens some stereo float arrays to mono int16.
        # SoundFile expects one row per frame and handles interleaving itself.
        import numpy as np
        import soundfile as sf

        samples = np.asarray(stem_source)
        if samples.ndim == 2 and samples.shape[1] > 2 and samples.shape[0] in (1, 2):
            samples = samples.T
        if samples.ndim not in (1, 2) or not samples.size or (samples.ndim == 2 and samples.shape[1] > 2):
            raise ValueError(f"Invalid separated audio shape: {samples.shape}")
        if samples.dtype == np.float16:
            samples = samples.astype(np.float32)
        sf.write(output_dir / Path(stem_path).name, samples, sample_rate, subtype="PCM_16")

    @staticmethod
    def _clean_vocal(path: Path, *, dereverb: bool, denoise: bool) -> None:
        """Attenuate late reflections and stationary noise in overlapping windows."""
        import numpy as np
        import soundfile as sf
        from scipy import signal

        temporary = path.with_suffix(".filtered.wav")
        try:
            with sf.SoundFile(path) as source, sf.SoundFile(
                temporary, "w", source.samplerate, source.channels, subtype=source.subtype
            ) as destination:
                rate = source.samplerate
                # Keep a second of context around each block for the decaying power estimate.
                for start in range(0, source.frames, 10 * rate):
                    offset = max(0, start - rate)
                    source.seek(offset)
                    block = source.read(start - offset + 11 * rate, dtype="float32", always_2d=True)
                    window = min(2048, len(block))
                    if window >= 8:
                        hop = window // 4
                        for channel in block.T:
                            _, _, spectrum = signal.stft(channel, nperseg=window, noverlap=window - hop)
                            power = np.abs(spectrum) ** 2
                            residual = np.zeros_like(power)
                            if denoise:
                                residual += np.quantile(power, 0.12, axis=1, keepdims=True)
                            if dereverb:
                                delay = max(1, round(0.05 * rate / hop))
                                decay = np.exp(-hop / (rate * 0.12))
                                tail = signal.lfilter([1 - decay], [1, -decay], power, axis=1)
                                residual[:, delay:] += 0.18 * tail[:, :-delay]
                            gain = np.sqrt(np.clip(1 - residual / (power + 1e-12), 0.16, 1.0))
                            _, filtered = signal.istft(spectrum * gain, nperseg=window, noverlap=window - hop)
                            channel[:] = filtered[:len(channel)]
                    destination.write(block[start - offset:start - offset + 10 * rate])
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)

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
            info = sf.info(str(input_path))
            # The separator resamples to 44.1 kHz before processing each chunk.
            input_frames = math.ceil(chunk_size * info.samplerate / 44100)
            if input_frames <= 0 or info.frames >= input_frames:
                return input_path, None, None
            audio, sample_rate = sf.read(str(input_path), always_2d=True, dtype="float32")
        except Exception:
            return input_path, None, None

        padded = np.zeros((input_frames, audio.shape[1]), dtype=audio.dtype)
        padded[: audio.shape[0]] = audio
        temporary_input = output_dir / f".{input_path.stem}_padded.wav"
        sf.write(str(temporary_input), padded, sample_rate, subtype="FLOAT")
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
