from __future__ import annotations

import os
import shutil
import subprocess
import threading
from pathlib import Path
from typing import Any

from ...core.paths import WORKERS_ROOT
from ...jobs.inference_process import run_inference
from ...model_management.download_utils import download_with_fallback
from ...core.settings import RUNTIME_ROOT, SEED_VC_MODEL_ROOT, SEED_VC_PYTHON, SEED_VC_SOURCE


class SeedVcUnavailable(RuntimeError):
    pass


class SeedVcModelNotFound(FileNotFoundError):
    pass


class SeedVcEngine:
    MODEL_DEFINITIONS = {
        "seedvc-realtime": {
            "checkpoint": "DiT_uvit_tat_xlsr_ema.pth",
            "config": "config_dit_mel_seed_uvit_xlsr_tiny.yml",
            "name": "Seed-VC XLSR Tiny Real-time",
            "sample_rate": 22050,
            "task": "realtime_voice_conversion",
            "realtime_capable": True,
        },
        "seedvc-small-wavenet": {
            "checkpoint": "DiT_seed_v2_uvit_whisper_small_wavenet_bigvgan_pruned.pth",
            "config": "config_dit_mel_seed_uvit_whisper_small_wavenet.yml",
            "name": "Seed-VC Whisper Small",
            "sample_rate": 22050,
            "task": "voice_conversion",
            "realtime_capable": False,
        },
        "seedvc-base-f0": {
            "checkpoint": "DiT_seed_v2_uvit_whisper_base_f0_44k_bigvgan_pruned_ft_ema.pth",
            "config": "config_dit_mel_seed_uvit_whisper_base_f0_44k.yml",
            "name": "Seed-VC Whisper Base F0",
            "sample_rate": 44100,
            "task": "singing_voice_conversion",
            "realtime_capable": False,
        },
    }
    REALTIME_MODEL_IDS = ("seedvc-realtime", "seedvc-small-wavenet")
    MODEL_DOWNLOADS = {
        "seedvc-realtime": {
            "source": "modelscope",
            "fallback_source": "huggingface",
            "size_bytes": 1_521_786_273,
            "steps": (
                {
                    "repo_id": "AI-ModelScope/SeedVC",
                    "local_dir": "checkpoints/modelscope-seedvc",
                    "allow_patterns": (
                        "Seed-VC/DiT_uvit_tat_xlsr_ema.pth",
                        "Seed-VC/config_dit_mel_seed_uvit_xlsr_tiny.yml",
                    ),
                },
                {
                    "repo_id": "AI-ModelScope/SeedVC",
                    "local_dir": "dependencies/seedvc",
                    "allow_patterns": ("campplus/campplus_cn_common.bin",),
                },
                {
                    "repo_id": "iic/CosyVoice-300M",
                    "local_dir": "dependencies/cosyvoice-300m",
                    "allow_patterns": ("hift.pt",),
                },
                {
                    "repo_id": "facebook/wav2vec2-xls-r-300m",
                    "local_dir": "speech_tokenizers/wav2vec2-xls-r-300m",
                    "allow_patterns": ("config.json", "configuration.json", "preprocessor_config.json", "pytorch_model.bin"),
                },
            ),
            "fallback_steps": (
                {
                    "repo_id": "Plachta/Seed-VC",
                    "local_dir": "checkpoints/modelscope-seedvc/Seed-VC",
                    "allow_patterns": ("DiT_uvit_tat_xlsr_ema.pth", "config_dit_mel_seed_uvit_xlsr_tiny.yml"),
                },
                {
                    "repo_id": "funasr/campplus",
                    "local_dir": "dependencies/seedvc/campplus",
                    "allow_patterns": ("campplus_cn_common.bin",),
                },
                {
                    "repo_id": "FunAudioLLM/CosyVoice-300M",
                    "local_dir": "dependencies/cosyvoice-300m",
                    "allow_patterns": ("hift.pt",),
                },
                {
                    "repo_id": "facebook/wav2vec2-xls-r-300m",
                    "local_dir": "speech_tokenizers/wav2vec2-xls-r-300m",
                    "allow_patterns": ("config.json", "preprocessor_config.json", "pytorch_model.bin"),
                },
            ),
        },
        "seedvc-small-wavenet": {
            "source": "modelscope",
            "fallback_source": "huggingface",
            "size_bytes": 1_884_762_319,
            "steps": (
                {
                    "repo_id": "AI-ModelScope/SeedVC",
                    "local_dir": "checkpoints/modelscope-seedvc",
                    "allow_patterns": (
                        "Seed-VC/DiT_seed_v2_uvit_whisper_small_wavenet_bigvgan_pruned.pth",
                        "Seed-VC/config_dit_mel_seed_uvit_whisper_small_wavenet.yml",
                    ),
                },
                {
                    "repo_id": "AI-ModelScope/SeedVC",
                    "local_dir": "dependencies/seedvc",
                    "allow_patterns": ("campplus/campplus_cn_common.bin",),
                },
                {
                    "repo_id": "AI-ModelScope/SeedVC",
                    "local_dir": "dependencies",
                    "allow_patterns": ("bigvgan/bigvgan_generator.pt", "bigvgan/config.json"),
                },
                {
                    "repo_id": "AI-ModelScope/SeedVC",
                    "local_dir": "speech_tokenizers",
                    "allow_patterns": ("whisper-small/config.json", "whisper-small/preprocessor_config.json", "whisper-small/model.safetensors"),
                },
            ),
            "fallback_steps": (
                {
                    "repo_id": "Plachta/Seed-VC",
                    "local_dir": "checkpoints/modelscope-seedvc/Seed-VC",
                    "allow_patterns": (
                        "DiT_seed_v2_uvit_whisper_small_wavenet_bigvgan_pruned.pth",
                        "config_dit_mel_seed_uvit_whisper_small_wavenet.yml",
                    ),
                },
                {
                    "repo_id": "funasr/campplus",
                    "local_dir": "dependencies/seedvc/campplus",
                    "allow_patterns": ("campplus_cn_common.bin",),
                },
                {
                    "repo_id": "nvidia/bigvgan_v2_22khz_80band_256x",
                    "local_dir": "dependencies/bigvgan",
                    "allow_patterns": ("bigvgan_generator.pt", "config.json"),
                },
                {
                    "repo_id": "openai/whisper-small",
                    "local_dir": "speech_tokenizers/whisper-small",
                    "allow_patterns": ("config.json", "preprocessor_config.json", "model.safetensors"),
                },
            ),
        },
        "seedvc-base-f0": {
            "source": "modelscope",
            "fallback_source": "huggingface",
            "size_bytes": 2_486_312_319,
            "steps": (
                {
                    "repo_id": "AI-ModelScope/SeedVC",
                    "local_dir": "checkpoints/modelscope-seedvc",
                    "allow_patterns": (
                        "Seed-VC/DiT_seed_v2_uvit_whisper_base_f0_44k_bigvgan_pruned_ft_ema.pth",
                        "Seed-VC/config_dit_mel_seed_uvit_whisper_base_f0_44k.yml",
                    ),
                },
                {
                    "repo_id": "AI-ModelScope/SeedVC",
                    "local_dir": "dependencies/seedvc",
                    "allow_patterns": ("campplus/campplus_cn_common.bin",),
                },
                {
                    "repo_id": "AI-ModelScope/SeedVC",
                    "local_dir": "dependencies",
                    "allow_patterns": ("bigvgan_44k/bigvgan_generator.pt", "bigvgan_44k/config.json"),
                },
                {
                    "repo_id": "AI-ModelScope/SeedVC",
                    "local_dir": "dependencies/seedvc",
                    "allow_patterns": ("rmvpe/rmvpe.pt",),
                },
                {
                    "repo_id": "AI-ModelScope/SeedVC",
                    "local_dir": "speech_tokenizers",
                    "allow_patterns": ("whisper-small/config.json", "whisper-small/preprocessor_config.json", "whisper-small/model.safetensors"),
                },
            ),
            "fallback_steps": (
                {
                    "repo_id": "Plachta/Seed-VC",
                    "local_dir": "checkpoints/modelscope-seedvc/Seed-VC",
                    "allow_patterns": (
                        "DiT_seed_v2_uvit_whisper_base_f0_44k_bigvgan_pruned_ft_ema.pth",
                        "config_dit_mel_seed_uvit_whisper_base_f0_44k.yml",
                    ),
                },
                {
                    "repo_id": "funasr/campplus",
                    "local_dir": "dependencies/seedvc/campplus",
                    "allow_patterns": ("campplus_cn_common.bin",),
                },
                {
                    "repo_id": "nvidia/bigvgan_v2_44khz_128band_512x",
                    "local_dir": "dependencies/bigvgan_44k",
                    "allow_patterns": ("bigvgan_generator.pt", "config.json"),
                },
                {
                    "repo_id": "lj1995/VoiceConversionWebUI",
                    "local_dir": "dependencies/seedvc/rmvpe",
                    "allow_patterns": ("rmvpe.pt",),
                },
                {
                    "repo_id": "openai/whisper-small",
                    "local_dir": "speech_tokenizers/whisper-small",
                    "allow_patterns": ("config.json", "preprocessor_config.json", "model.safetensors"),
                },
            ),
        },
    }
    MODEL_LOCAL_REQUIREMENTS = {
        "seedvc-realtime": (
            "speech_tokenizers/wav2vec2-xls-r-300m/config.json",
            "speech_tokenizers/wav2vec2-xls-r-300m/pytorch_model.bin",
            "dependencies/seedvc/campplus/campplus_cn_common.bin",
            "dependencies/cosyvoice-300m/hift.pt",
        ),
        "seedvc-small-wavenet": (
            "speech_tokenizers/whisper-small/config.json",
            "speech_tokenizers/whisper-small/preprocessor_config.json",
            "speech_tokenizers/whisper-small/model.safetensors",
            "dependencies/seedvc/campplus/campplus_cn_common.bin",
            "dependencies/bigvgan/bigvgan_generator.pt",
            "dependencies/bigvgan/config.json",
        ),
        "seedvc-base-f0": (
            "speech_tokenizers/whisper-small/config.json",
            "speech_tokenizers/whisper-small/preprocessor_config.json",
            "speech_tokenizers/whisper-small/model.safetensors",
            "dependencies/seedvc/campplus/campplus_cn_common.bin",
            "dependencies/bigvgan_44k/bigvgan_generator.pt",
            "dependencies/bigvgan_44k/config.json",
            "dependencies/seedvc/rmvpe/rmvpe.pt",
        ),
    }

    def __init__(
        self,
        model_root: Path = SEED_VC_MODEL_ROOT,
        source_dir: Path = SEED_VC_SOURCE,
        python_executable: Path = SEED_VC_PYTHON,
    ) -> None:
        self.model_root = model_root.resolve()
        self.checkpoint_root = (self.model_root / "checkpoints").resolve()
        self.source_dir = source_dir.resolve()
        self.python_executable = python_executable.resolve()
        self.runner_path = WORKERS_ROOT / "seed_vc_runner.py"
        self._lock = threading.Lock()
        self._device_lock = threading.Lock()
        self._device_available: bool | None = None

    def device_available(self) -> bool:
        """Check the accelerator from the same Python environment as the worker."""
        if self._device_available is not None:
            return self._device_available
        with self._device_lock:
            if self._device_available is not None:
                return self._device_available
            try:
                proc = subprocess.run(
                    [
                        str(self.python_executable),
                        "-c",
                        (
                            "import torch; "
                            "mps = hasattr(torch.backends, 'mps') and torch.backends.mps.is_available(); "
                            "print('1' if torch.cuda.is_available() or mps else '0')"
                        ),
                    ],
                    cwd=str(self.model_root),
                    capture_output=True,
                    text=True,
                    timeout=5,
                    check=False,
                )
            except (OSError, subprocess.SubprocessError):
                self._device_available = False
                return False
            self._device_available = proc.returncode == 0 and proc.stdout.strip().splitlines()[-1:] == ["1"]
            return self._device_available

    def list_models(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        for model_id, definition in self.MODEL_DEFINITIONS.items():
            checkpoint, config = self.find_model_files(definition)
            if not checkpoint or not config or not self._local_dependencies_ready(model_id):
                continue
            items.append(
                {
                    "id": model_id,
                    "engine": "seedvc",
                    "name": definition["name"],
                    "version": checkpoint.stem,
                    "status": "ready",
                    "tasks": [definition["task"]],
                    "sample_rate": definition["sample_rate"],
                    "requires_reference_audio": True,
                    "size_bytes": checkpoint.stat().st_size + config.stat().st_size,
                    "files": [checkpoint.name, config.name],
                    "realtime_capable": model_id in self.REALTIME_MODEL_IDS,
                    "realtime_mode": (
                        "realtime"
                        if model_id == "seedvc-realtime"
                        else "experimental_fallback"
                        if model_id in self.REALTIME_MODEL_IDS
                        else None
                    ),
                }
            )
        return items

    def catalog_models(self) -> list[dict[str, Any]]:
        installed = {item["id"]: item for item in self.list_models()}
        items: list[dict[str, Any]] = []
        for model_id, definition in self.MODEL_DEFINITIONS.items():
            item = dict(installed.get(model_id, {}))
            download = self.MODEL_DOWNLOADS.get(model_id)
            if not item:
                item = {
                    "id": model_id,
                    "engine": "seedvc",
                    "name": definition["name"],
                    "version": definition["checkpoint"].removesuffix(".pth"),
                    "status": "available",
                    "tasks": [definition["task"]],
                    "sample_rate": definition["sample_rate"],
                    "requires_reference_audio": True,
                    "size_bytes": download["size_bytes"] if download else None,
                    "files": [definition["checkpoint"], definition["config"]],
                    "realtime_capable": model_id in self.REALTIME_MODEL_IDS,
                    "realtime_mode": (
                        "realtime"
                        if model_id == "seedvc-realtime"
                        else "experimental_fallback"
                        if model_id in self.REALTIME_MODEL_IDS
                        else None
                    ),
                }
            item["downloadable"] = bool(download)
            item["download_source"] = download["source"] if download else None
            item["download_sources"] = (
                [download["source"], download["fallback_source"]]
                if download and download.get("fallback_source")
                else [download["source"]]
                if download
                else []
            )
            item["download_fallback_source"] = download.get("fallback_source") if download else None
            item["download_size_bytes"] = download["size_bytes"] if download else None
            items.append(item)
        return items

    def download_model(self, model_id: str, progress_callback: Any | None = None) -> dict[str, Any]:
        download = self.MODEL_DOWNLOADS.get(model_id)
        if not download:
            raise FileNotFoundError(f"Seed-VC model has no configured download source: {model_id}")
        download_with_fallback(
            model_root=self.model_root,
            primary_source=download["source"],
            primary_steps=download["steps"],
            fallback_source=download.get("fallback_source"),
            fallback_steps=download.get("fallback_steps", ()),
            progress_callback=progress_callback,
        )

        item = next((model for model in self.catalog_models() if model["id"] == model_id), None)
        if not item or item.get("status") != "ready":
            raise RuntimeError(f"Seed-VC model download completed but required files are still missing: {model_id}")
        return item

    def resolve_model(self, model_id: str | None, f0_condition: bool) -> tuple[str, Path, Path, dict[str, Any]]:
        normalized = (model_id or "").strip().lower()
        aliases = {
            "seedvc-small": "seedvc-small-wavenet",
            "seedvc-small-wavenet": "seedvc-small-wavenet",
            "seedvc-base": "seedvc-base-f0",
            "seedvc-base-f0": "seedvc-base-f0",
            "seedvc-singing-f0": "seedvc-base-f0",
            "seedvc-svc": "seedvc-base-f0",
        }
        selected_id = aliases.get(normalized)
        if selected_id is None and normalized:
            for candidate_id, definition in self.MODEL_DEFINITIONS.items():
                if normalized in {definition["checkpoint"].lower(), definition["config"].lower()}:
                    selected_id = candidate_id
                    break
            if selected_id is None:
                raise FileNotFoundError(f"Seed-VC model not found: {model_id}")
        if selected_id is None:
            selected_id = "seedvc-base-f0" if f0_condition else "seedvc-small-wavenet"

        definition = self.MODEL_DEFINITIONS[selected_id]
        checkpoint, config = self.find_model_files(definition)
        if not checkpoint or not config or not self._local_dependencies_ready(selected_id):
            raise FileNotFoundError(f"Seed-VC model is not available: {selected_id}")
        return selected_id, checkpoint, config, definition

    def resolve_realtime_model(
        self, model_id: str | None = None
    ) -> tuple[str, Path, Path, dict[str, Any]]:
        """Resolve a model that can be used by the streaming worker.

        The XLSR Tiny checkpoint is the preferred low-latency model. The
        Whisper Small checkpoint is accepted as an experimental fallback when
        the dedicated real-time checkpoint has not been installed yet.
        """

        aliases = {
            "seedvc-realtime": "seedvc-realtime",
            "seedvc-tiny": "seedvc-realtime",
            "seedvc-tat-xlsr-tiny": "seedvc-realtime",
            "seed-uvit-tat-xlsr-tiny": "seedvc-realtime",
            "seedvc-small": "seedvc-small-wavenet",
            "seedvc-small-wavenet": "seedvc-small-wavenet",
        }
        normalized = (model_id or "").strip().lower()
        candidates = [aliases[normalized]] if normalized in aliases else []
        if normalized and not candidates:
            raise SeedVcModelNotFound(f"Seed-VC real-time model not found: {model_id}")
        if not candidates:
            candidates = list(self.REALTIME_MODEL_IDS)

        for candidate_id in candidates:
            definition = self.MODEL_DEFINITIONS[candidate_id]
            checkpoint, config = self.find_model_files(definition)
            if checkpoint and config and self._local_dependencies_ready(candidate_id):
                return candidate_id, checkpoint, config, definition

        requested = candidates[0]
        raise SeedVcModelNotFound(f"Seed-VC real-time model is not available: {requested}")

    def realtime_capabilities(self, gpu_available: bool | None = None) -> dict[str, Any]:
        dedicated_checkpoint, dedicated_config = self.find_model_files(self.MODEL_DEFINITIONS["seedvc-realtime"])
        dedicated_available = bool(
            dedicated_checkpoint
            and dedicated_config
            and self._local_dependencies_ready("seedvc-realtime")
        )
        fallback_checkpoint, fallback_config = self.find_model_files(self.MODEL_DEFINITIONS["seedvc-small-wavenet"])
        fallback_available = bool(
            fallback_checkpoint
            and fallback_config
            and self._local_dependencies_ready("seedvc-small-wavenet")
        )
        source_available = (self.source_dir / "real-time-gui.py").is_file()
        python_available = self.python_executable.is_file()
        selected_model = None
        mode = "unavailable"
        if dedicated_available:
            selected_model = "seedvc-realtime"
            mode = "realtime"
        elif fallback_available:
            selected_model = "seedvc-small-wavenet"
            mode = "experimental_fallback"
        gpu_ready = gpu_available is not False
        available = bool(selected_model and source_available and python_available and gpu_ready)
        return {
            "available": available,
            "mode": mode,
            "model_id": selected_model,
            "dedicated_model_available": dedicated_available,
            "source_available": source_available,
            "python_available": python_available,
            "gpu_required": True,
            "supported_sample_rates": [16000, 22050, 44100, 48000],
            # The experimental Whisper Small fallback is substantially slower
            # than the XLSR Tiny real-time checkpoint. Give it enough budget to
            # avoid building a backlog on the default GPU while keeping the
            # dedicated model at the lower-latency setting.
            "default_block_ms": 280 if mode == "experimental_fallback" else 180,
            "default_crossfade_ms": 40,
        }

    def convert(
        self,
        source_path: Path,
        reference_path: Path,
        output_dir: Path,
        *,
        model_id: str | None,
        diffusion_steps: int,
        length_adjust: float,
        inference_cfg_rate: float,
        f0_condition: bool,
        auto_f0_adjust: bool,
        pitch_shift: int,
    ) -> Path:
        if not source_path.is_file():
            raise FileNotFoundError(f"Source vocal not found: {source_path}")
        if not reference_path.is_file():
            raise FileNotFoundError(f"Reference audio not found: {reference_path}")
        if not self.source_dir.joinpath("inference.py").is_file():
            raise SeedVcUnavailable(f"Seed-VC source directory is missing inference.py: {self.source_dir}")
        if not self.python_executable.is_file():
            raise SeedVcUnavailable(f"Seed-VC Python executable not found: {self.python_executable}")
        if not self.runner_path.is_file():
            raise SeedVcUnavailable(f"Seed-VC runner not found: {self.runner_path}")

        selected_id, checkpoint, config, _ = self.resolve_model(model_id, f0_condition)
        # Each bundled checkpoint has a fixed conditioning mode.  Derive the
        # runner flag from the selected model so an explicit model choice cannot
        # accidentally load the wrong Seed-VC branch.
        effective_f0_condition = selected_id == "seedvc-base-f0"
        output_dir.mkdir(parents=True, exist_ok=True)
        command = [
            str(self.python_executable),
            str(self.runner_path),
            "--seed-vc-source",
            str(self.source_dir),
            "--model-root",
            str(self.model_root),
            "--source",
            str(source_path),
            "--target",
            str(reference_path),
            "--output",
            str(output_dir),
            "--checkpoint",
            str(checkpoint),
            "--config",
            str(config),
            "--diffusion-steps",
            str(diffusion_steps),
            "--length-adjust",
            str(length_adjust),
            "--inference-cfg-rate",
            str(inference_cfg_rate),
            "--f0-condition",
            str(effective_f0_condition).lower(),
            "--auto-f0-adjust",
            str(auto_f0_adjust).lower(),
            "--semi-tone-shift",
            str(pitch_shift),
            "--fp16",
            "true",
        ]
        environment = os.environ.copy()
        self._ensure_ffmpeg(environment)
        environment["PYTHONUNBUFFERED"] = "1"

        with self._lock:
            result = run_inference(command, cwd=self.model_root, env=environment)
        if result.returncode != 0:
            details = (result.stderr or result.stdout or "Seed-VC inference failed").strip()
            raise RuntimeError(f"Seed-VC inference failed for {selected_id}: {details[-4000:]}")

        outputs = sorted(
            (path for path in output_dir.glob("*.wav") if path != source_path and path.stat().st_size),
            key=lambda path: path.stat().st_mtime_ns,
            reverse=True,
        )
        if not outputs:
            details = (result.stdout or "").strip()
            raise RuntimeError(f"Seed-VC did not produce an output file. {details[-1000:]}")
        return outputs[0]

    def find_model_files(self, definition: dict[str, Any]) -> tuple[Path | None, Path | None]:
        if not self.checkpoint_root.is_dir():
            return None, None
        preferred_root = self.checkpoint_root / "modelscope-seedvc" / "Seed-VC"
        search_roots = [preferred_root, self.checkpoint_root]
        checkpoint = self._first_model_file(search_roots, definition["checkpoint"])
        config = self._first_model_file(search_roots, definition["config"])
        if checkpoint is None:
            checkpoint = next(self.checkpoint_root.rglob(definition["checkpoint"]), None)
        if config is None:
            config = next(self.checkpoint_root.rglob(definition["config"]), None)
        return checkpoint, config

    @staticmethod
    def _first_model_file(search_roots: list[Path], filename: str) -> Path | None:
        for root in search_roots:
            candidate = root / filename
            if candidate.is_file():
                return candidate
        return None

    def _local_dependencies_ready(self, model_id: str) -> bool:
        required_files = self.MODEL_LOCAL_REQUIREMENTS.get(model_id, ())
        return all((self.model_root / relative_path).is_file() for relative_path in required_files)

    @staticmethod
    def _ensure_ffmpeg(environment: dict[str, str]) -> None:
        if shutil.which("ffmpeg", path=environment.get("PATH")):
            return
        try:
            import imageio_ffmpeg

            ffmpeg_path = Path(imageio_ffmpeg.get_ffmpeg_exe()).resolve()
        except Exception:
            return
        bundled_dir = RUNTIME_ROOT / "tools"
        bundled_dir.mkdir(parents=True, exist_ok=True)
        bundled_ffmpeg = bundled_dir / "ffmpeg.exe"
        if not bundled_ffmpeg.exists() or bundled_ffmpeg.stat().st_size != ffmpeg_path.stat().st_size:
            shutil.copy2(ffmpeg_path, bundled_ffmpeg)
        environment["PATH"] = f"{bundled_dir}{os.pathsep}{environment.get('PATH', '')}"
