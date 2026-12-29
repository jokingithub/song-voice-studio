from __future__ import annotations

import argparse
import contextlib
import importlib.util
import json
import os
import struct
import sys
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import numpy as np


MESSAGE_HEADER = struct.Struct("<cI")


def _find_local_dependency(model_root: Path, source_dir: Path, filename: str) -> Path | None:
    preferred_roots = [
        model_root / "dependencies" / "seedvc" / "campplus",
        model_root / "dependencies" / "seedvc",
        model_root / "dependencies" / "cosyvoice-300m",
        model_root / "dependencies",
        model_root / "checkpoints",
        source_dir / "checkpoints",
    ]
    for root in preferred_roots:
        candidate = root / filename
        if candidate.is_file():
            return candidate.resolve()
    for root in preferred_roots[2:]:
        if not root.is_dir():
            continue
        candidate = next(root.rglob(filename), None)
        if candidate and candidate.is_file():
            return candidate.resolve()
    return None


def _patch_local_model_loader(module: Any, model_root: Path, source_dir: Path) -> None:
    original_loader = module.load_custom_model_from_hf
    local_only_repositories = {
        "funasr/campplus",
        "funaudiollm/cosyvoice-300m",
        "nvidia/bigvgan_v2_22khz_80band_256x",
        "lj1995/voiceconversionwebui",
    }

    def load_model(repo_id: str, model_filename: str = "pytorch_model.bin", config_filename: str | None = None):
        local_model = _find_local_dependency(model_root, source_dir, model_filename)
        if local_model:
            if config_filename is None:
                return str(local_model)
            local_config = _find_local_dependency(model_root, source_dir, config_filename)
            if local_config:
                return str(local_model), str(local_config)
        if repo_id.lower() in local_only_repositories:
            raise FileNotFoundError(
                f"Seed-VC dependency is missing locally: {repo_id}/{model_filename}. "
                "请先从魔搭下载到 models/downloads/seed-vc/dependencies。"
            )
        return original_loader(repo_id, model_filename, config_filename)

    module.load_custom_model_from_hf = load_model


def _prepare_local_config(config_path: Path, model_root: Path) -> Path:
    """Point the XLSR tokenizer at its ModelScope snapshot when available."""
    try:
        import yaml

        config = yaml.safe_load(config_path.read_text(encoding="utf-8"))
    except Exception:
        return config_path
    model_params = config.setdefault("model_params", {})
    tokenizer = model_params.setdefault("speech_tokenizer", {})
    tokenizer_type = tokenizer.get("type")
    if tokenizer_type == "xlsr":
        tokenizer_path = model_root / "speech_tokenizers" / "wav2vec2-xls-r-300m"
    elif tokenizer_type == "whisper":
        tokenizer_path = model_root / "speech_tokenizers" / "whisper-small"
    else:
        tokenizer_path = None
    changed = False
    if tokenizer_path and tokenizer_path.is_dir():
        tokenizer["name"] = str(tokenizer_path.resolve())
        changed = True

    vocoder = model_params.get("vocoder", {})
    if vocoder.get("type") == "bigvgan":
        vocoder_name = str(vocoder.get("name", ""))
        if "44khz" in vocoder_name.lower():
            vocoder_path = model_root / "dependencies" / "bigvgan_44k"
        else:
            vocoder_path = model_root / "dependencies" / "bigvgan"
        if vocoder_path.is_dir():
            vocoder["name"] = str(vocoder_path.resolve())
            changed = True

    if not changed:
        return config_path
    runtime_dir = model_root / "runtime"
    runtime_dir.mkdir(parents=True, exist_ok=True)
    local_config = runtime_dir / f"realtime-config-{os.getpid()}.yml"
    # The upstream GUI opens its YAML file with the Windows locale.  Escaping
    # non-ASCII paths keeps the generated config readable under GBK as well as
    # UTF-8 when the project directory contains Chinese characters.
    local_config.write_text(yaml.safe_dump(config, allow_unicode=False, sort_keys=False), encoding="ascii")
    return local_config


def write_message(kind: bytes, payload: bytes = b"") -> None:
    output = sys.stdout.buffer
    output.write(MESSAGE_HEADER.pack(kind, len(payload)))
    output.write(payload)
    output.flush()


def write_json(kind: bytes, payload: dict[str, Any]) -> None:
    write_message(kind, json.dumps(payload, ensure_ascii=False).encode("utf-8"))


def read_exact(size: int) -> bytes | None:
    chunks: list[bytes] = []
    remaining = size
    while remaining:
        chunk = sys.stdin.buffer.read(remaining)
        if not chunk:
            return None
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def read_message() -> tuple[bytes, bytes] | None:
    header = read_exact(MESSAGE_HEADER.size)
    if header is None:
        return None
    kind, size = MESSAGE_HEADER.unpack(header)
    payload = read_exact(size)
    if payload is None:
        return None
    return kind, payload


def resample_audio(audio: np.ndarray, source_rate: int, target_rate: int, target_length: int | None = None) -> np.ndarray:
    if source_rate == target_rate and target_length is None:
        return np.asarray(audio, dtype=np.float32)
    if audio.size == 0:
        return np.zeros(target_length or 0, dtype=np.float32)
    output_length = target_length or max(1, round(audio.shape[0] * target_rate / source_rate))
    if output_length == audio.shape[0] and source_rate == target_rate:
        return np.asarray(audio, dtype=np.float32)
    source_positions = np.arange(audio.shape[0], dtype=np.float64)
    target_positions = np.linspace(0, max(0, audio.shape[0] - 1), output_length)
    return np.interp(target_positions, source_positions, audio).astype(np.float32)


def _enable_cuda_fast_path(torch: Any, device: Any) -> None:
    """Enable safe CUDA kernels for the isolated real-time worker."""
    if device.type != "cuda":
        return
    # The worker owns its process and model, so these flags cannot affect the
    # API process or another inference job. TF32 is a good fit for the
    # convolution and transformer layers used by the real-time checkpoint.
    torch.backends.cuda.matmul.allow_tf32 = True
    torch.backends.cudnn.allow_tf32 = True
    # Input lengths are fixed for a session, but enabling benchmark here makes
    # the first warm-up select kernels for every convolution and can delay
    # startup by tens of seconds on some NVIDIA drivers. TF32 is kept without
    # that one-time search.
    torch.backends.cudnn.benchmark = False
    try:
        torch.set_float32_matmul_precision("high")
    except (AttributeError, RuntimeError):
        pass


def _install_fast_custom_infer(module: Any, torch: Any) -> None:
    """Remove per-frame CUDA timing and logging from upstream custom_infer.

    Seed-VC's GUI implementation synchronizes the GPU before and after every
    semantic encoder call so it can display a timing label. That synchronization
    is unnecessary for the framed worker and becomes visible as audio jitter.
    Keep the same conversion math while avoiding the timing-only synchronizes
    and using a no-op context for the FP32 path.
    """
    # torch.no_grad wraps the upstream function, so its ``__globals__`` points
    # at PyTorch's decorator helper. The loaded module dictionary contains the
    # actual Seed-VC globals and remains stable for the whole worker session.
    upstream_globals = module.__dict__

    # The upstream CFM keeps mutable inference caches. ``inference_mode``
    # marks tensors as immutable and conflicts with those cache updates, while
    # ``no_grad`` preserves the same safe allocation behavior as upstream.
    @torch.no_grad()
    def fast_custom_infer(
        model_set: Any,
        reference_wav: np.ndarray,
        new_reference_wav_name: str,
        input_wav_res: Any,
        block_frame_16k: int,
        skip_head: int,
        skip_tail: int,
        return_length: int,
        diffusion_steps: int,
        inference_cfg_rate: float,
        max_prompt_length: float,
        cd_difference: float = 2.0,
    ) -> Any:
        model, semantic_fn, vocoder_fn, campplus_model, to_mel, mel_fn_args = model_set
        device = upstream_globals["device"]
        fp16 = bool(upstream_globals.get("fp16", False))
        sample_rate = mel_fn_args["sampling_rate"]
        hop_length = mel_fn_args["hop_size"]

        if (
            upstream_globals.get("prompt_condition") is None
            or upstream_globals.get("reference_wav_name") != new_reference_wav_name
            or upstream_globals.get("prompt_len") != max_prompt_length
        ):
            prompt_len = max_prompt_length
            reference_wav = reference_wav[: int(sample_rate * prompt_len)]
            reference_wav_tensor = torch.from_numpy(reference_wav).to(device)
            ori_waves_16k = upstream_globals["torchaudio"].functional.resample(
                reference_wav_tensor, sample_rate, 16000
            )
            semantic_reference = semantic_fn(ori_waves_16k.unsqueeze(0))
            feat2 = upstream_globals["torchaudio"].compliance.kaldi.fbank(
                ori_waves_16k.unsqueeze(0),
                num_mel_bins=80,
                dither=0,
                sample_frequency=16000,
            )
            feat2 = feat2 - feat2.mean(dim=0, keepdim=True)
            style2 = campplus_model(feat2.unsqueeze(0))
            mel2 = to_mel(reference_wav_tensor.unsqueeze(0))
            target2_lengths = torch.tensor([mel2.size(2)], device=mel2.device, dtype=torch.long)
            prompt_condition = model.length_regulator(
                semantic_reference, ylens=target2_lengths, n_quantizers=3, f0=None
            )[0]
            upstream_globals["prompt_condition"] = prompt_condition
            upstream_globals["mel2"] = mel2
            upstream_globals["style2"] = style2
            upstream_globals["reference_wav_name"] = new_reference_wav_name
            upstream_globals["prompt_len"] = prompt_len

        ce_dit_frame_difference = int(cd_difference * 50)
        semantic_input = semantic_fn(input_wav_res.unsqueeze(0))
        semantic_input = semantic_input[:, ce_dit_frame_difference:]
        target_length = int(
            (skip_head + return_length + skip_tail - ce_dit_frame_difference)
            / 50
            * sample_rate
            // hop_length
        )
        target_lengths = torch.tensor([target_length], device=semantic_input.device, dtype=torch.long)
        condition = model.length_regulator(
            semantic_input, ylens=target_lengths, n_quantizers=3, f0=None
        )[0]
        mel2 = upstream_globals["mel2"]
        cat_condition = torch.cat([upstream_globals["prompt_condition"], condition], dim=1)
        autocast_context = (
            torch.autocast(device_type=device.type, dtype=torch.float16)
            if fp16
            else contextlib.nullcontext()
        )
        with autocast_context:
            vc_target = model.cfm.inference(
                cat_condition,
                torch.tensor([cat_condition.size(1)], device=mel2.device, dtype=torch.long),
                mel2,
                upstream_globals["style2"],
                None,
                n_timesteps=diffusion_steps,
                inference_cfg_rate=inference_cfg_rate,
            )
            vc_target = vc_target[:, :, mel2.size(-1) :]
            vc_wave = vocoder_fn(vc_target).squeeze()

        output_len = return_length * sample_rate // 50
        tail_len = skip_tail * sample_rate // 50
        return vc_wave[-output_len - tail_len : -tail_len]

    module.custom_infer = fast_custom_infer


class StreamingSeedVc:
    def __init__(self, args: argparse.Namespace) -> None:
        import torch
        import torch.nn.functional as functional
        import librosa

        self.torch = torch
        self.functional = functional
        self.librosa = librosa
        if torch.cuda.is_available():
            self.device = torch.device(f"cuda:{args.gpu}")
        elif torch.backends.mps.is_available():
            self.device = torch.device("mps")
        else:
            raise RuntimeError("Seed-VC real-time conversion requires a CUDA or Apple MPS device")
        _enable_cuda_fast_path(torch, self.device)

        source_dir = Path(args.seed_vc_source).resolve()
        realtime_script = source_dir / "real-time-gui.py"
        if not realtime_script.is_file():
            raise FileNotFoundError(f"Seed-VC real-time script not found: {realtime_script}")
        sys.path.insert(0, str(source_dir))
        module_spec = importlib.util.spec_from_file_location("song_voice_seed_vc_realtime", realtime_script)
        if module_spec is None or module_spec.loader is None:
            raise RuntimeError(f"Could not load Seed-VC real-time script: {realtime_script}")
        module = importlib.util.module_from_spec(module_spec)
        # The upstream GUI prints progress to stdout.  This worker uses stdout
        # for a framed binary protocol, so keep upstream logs on stderr.
        with contextlib.redirect_stdout(sys.stderr):
            module_spec.loader.exec_module(module)
        module.device = self.device
        self.upstream = module
        model_root = Path(args.model_root).resolve()
        _patch_local_model_loader(module, model_root, source_dir)
        config_path = _prepare_local_config(Path(args.config).resolve(), model_root)

        model_args = SimpleNamespace(
            fp16=args.fp16,
            checkpoint_path=args.checkpoint,
            config_path=str(config_path),
        )
        with contextlib.redirect_stdout(sys.stderr):
            self.model_set = module.load_models(model_args)
        _install_fast_custom_infer(module, torch)
        self.model_sample_rate = int(self.model_set[-1]["sampling_rate"])
        self.stream_sample_rate = int(args.sample_rate)
        self.stream_block_frames = round(self.stream_sample_rate * args.block_ms / 1000)

        self.block_time = args.block_ms / 1000
        self.crossfade_time = args.crossfade_ms / 1000
        self.extra_time_ce = args.extra_context_ms / 1000
        self.extra_time = args.extra_model_context_ms / 1000
        self.extra_time_right = args.extra_right_ms / 1000
        self.diffusion_steps = int(args.diffusion_steps)
        self.requested_diffusion_steps = self.diffusion_steps
        self.minimum_diffusion_steps = min(self.diffusion_steps, 4)
        self.adaptive_diffusion = bool(args.adaptive_diffusion)
        self.over_budget_streak = 0
        self.inference_cfg_rate = float(args.inference_cfg_rate)
        self.max_prompt_length = float(args.max_prompt_length)
        self.reference_audio_path = str(Path(args.reference).resolve())
        self.reference_wav, _ = librosa.load(
            self.reference_audio_path,
            sr=self.model_sample_rate,
            mono=True,
        )

        self.zc = self.model_sample_rate // 50
        self.block_frame = round(self.block_time * self.model_sample_rate / self.zc) * self.zc
        self.block_frame_16k = 320 * self.block_frame // self.zc
        self.crossfade_frame = round(self.crossfade_time * self.model_sample_rate / self.zc) * self.zc
        self.sola_buffer_frame = min(self.crossfade_frame, 4 * self.zc)
        self.sola_search_frame = self.zc
        self.extra_frame = round(self.extra_time_ce * self.model_sample_rate / self.zc) * self.zc
        self.extra_frame_right = round(self.extra_time_right * self.model_sample_rate / self.zc) * self.zc
        input_context_length = (
            self.extra_frame
            + self.sola_buffer_frame
            + self.sola_search_frame
            + self.block_frame
            + self.extra_frame_right
        )
        if self.stream_sample_rate == 16000:
            # The browser sends 16 kHz blocks. Keeping this ring at the
            # semantic encoder's rate avoids a full GPU -> CPU -> GPU context
            # resample on every frame.
            self.input_wav_16k = self.torch.zeros(
                input_context_length // self.zc * 320,
                device=self.device,
                dtype=self.torch.float32,
            )
            self.input_wav_model = None
        else:
            # Preserve the original path for API clients that negotiate a
            # different stream rate.
            self.input_wav_16k = None
            self.input_wav_model = self.torch.zeros(
                input_context_length,
                device=self.device,
                dtype=self.torch.float32,
            )
        self.skip_head = self.extra_frame // self.zc
        self.skip_tail = self.extra_frame_right // self.zc
        self.return_length = (
            self.block_frame + self.sola_buffer_frame + self.sola_search_frame
        ) // self.zc
        self.fade_in_window = (
            self.torch.sin(
                0.5
                * np.pi
                * self.torch.linspace(
                    0.0,
                    1.0,
                    steps=max(1, self.sola_buffer_frame),
                    device=self.device,
                    dtype=self.torch.float32,
                )
            )
            ** 2
        )
        self.fade_out_window = 1 - self.fade_in_window
        self.sola_den_kernel = self.torch.ones(
            1,
            1,
            self.sola_buffer_frame,
            device=self.device,
            dtype=self.torch.float32,
        )
        self.sola_buffer = self.torch.zeros(
            self.sola_buffer_frame,
            device=self.device,
            dtype=self.torch.float32,
        )
        self.frame_index = 0

    def process(self, payload: bytes) -> tuple[bytes, dict[str, Any]]:
        if len(payload) % 4:
            raise ValueError("Audio frame must contain little-endian float32 samples")
        audio = np.frombuffer(payload, dtype="<f4").astype(np.float32, copy=False)
        if audio.size != self.stream_block_frames:
            raise ValueError(
                f"Expected {self.stream_block_frames} samples per frame, received {audio.size}"
            )
        if self.input_wav_16k is not None:
            self.input_wav_16k[:-self.block_frame_16k] = self.input_wav_16k[
                self.block_frame_16k :
            ].clone()
            self.input_wav_16k[-self.block_frame_16k :] = self.torch.from_numpy(audio).to(self.device)
            input_wav_res = self.input_wav_16k
        else:
            model_block = resample_audio(
                audio,
                self.stream_sample_rate,
                self.model_sample_rate,
                target_length=self.block_frame,
            )
            assert self.input_wav_model is not None
            self.input_wav_model[:-self.block_frame] = self.input_wav_model[
                self.block_frame :
            ].clone()
            self.input_wav_model[-self.block_frame :] = self.torch.from_numpy(model_block).to(self.device)
            input_wav_resampled = resample_audio(
                self.input_wav_model.detach().cpu().numpy(),
                self.model_sample_rate,
                16000,
            )
            input_wav_res = self.torch.from_numpy(input_wav_resampled).to(self.device)
        started_at = time.perf_counter()
        used_diffusion_steps = self.diffusion_steps
        infer_wav = self.upstream.custom_infer(
            self.model_set,
            self.reference_wav,
            self.reference_audio_path,
            input_wav_res,
            self.block_frame_16k,
            self.skip_head,
            self.skip_tail,
            self.return_length,
            used_diffusion_steps,
            self.inference_cfg_rate,
            self.max_prompt_length,
            self.extra_time_ce - self.extra_time,
        )
        infer_wav = infer_wav.reshape(-1).to(device=self.device, dtype=self.torch.float32)

        if self.sola_buffer_frame and infer_wav.shape[0] >= self.sola_buffer_frame:
            conv_input = infer_wav[None, None, : self.sola_buffer_frame + self.sola_search_frame]
            cor_nom = self.functional.conv1d(conv_input, self.sola_buffer[None, None, :])
            cor_den = self.torch.sqrt(
                self.functional.conv1d(
                    conv_input**2,
                    self.sola_den_kernel,
                )
                + 1e-8
            )
            correlation = cor_nom[0, 0] / cor_den[0, 0]
            sola_offset = int(self.torch.argmax(correlation, dim=0).item()) if correlation.numel() else 0
            infer_wav = infer_wav[sola_offset:]
            fade_length = min(self.sola_buffer_frame, infer_wav.shape[0])
            infer_wav[:fade_length] *= self.fade_in_window[:fade_length]
            infer_wav[:fade_length] += self.sola_buffer[:fade_length] * self.fade_out_window[:fade_length]
            if infer_wav.shape[0] >= self.block_frame + self.sola_buffer_frame:
                self.sola_buffer[:] = infer_wav[
                    self.block_frame : self.block_frame + self.sola_buffer_frame
                ]

        if infer_wav.shape[0] < self.block_frame:
            infer_wav = self.functional.pad(infer_wav, (0, self.block_frame - infer_wav.shape[0]))
        output_model = infer_wav[: self.block_frame].detach().float().cpu().numpy()
        output_stream = resample_audio(
            output_model,
            self.model_sample_rate,
            self.stream_sample_rate,
            target_length=self.stream_block_frames,
        )
        elapsed_ms = (time.perf_counter() - started_at) * 1000
        block_budget_ms = self.block_time * 1000
        if self.adaptive_diffusion and self.frame_index >= 1:
            if elapsed_ms > block_budget_ms * 0.9:
                self.over_budget_streak += 1
                if (
                    self.over_budget_streak >= 3
                    and self.diffusion_steps > self.minimum_diffusion_steps
                ):
                    self.diffusion_steps = max(
                        self.minimum_diffusion_steps, self.diffusion_steps - 2
                    )
                    self.over_budget_streak = 0
            else:
                self.over_budget_streak = 0
        metrics = {
            "type": "metrics",
            "frame_index": self.frame_index,
            "inference_ms": round(elapsed_ms, 1),
            "block_ms": round(self.block_time * 1000, 1),
            "sample_rate": self.stream_sample_rate,
            "samples": self.stream_block_frames,
            "diffusion_steps": used_diffusion_steps,
            "next_diffusion_steps": self.diffusion_steps,
            "adaptive_diffusion": self.adaptive_diffusion,
        }
        self.frame_index += 1
        return output_stream.astype("<f4", copy=False).tobytes(), metrics


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed-vc-source", required=True)
    parser.add_argument("--model-root", required=True)
    parser.add_argument("--checkpoint", required=True)
    parser.add_argument("--config", required=True)
    parser.add_argument("--reference", required=True)
    parser.add_argument("--sample-rate", type=int, required=True)
    parser.add_argument("--block-ms", type=int, required=True)
    parser.add_argument("--crossfade-ms", type=int, required=True)
    parser.add_argument("--diffusion-steps", type=int, required=True)
    parser.add_argument("--inference-cfg-rate", type=float, required=True)
    parser.add_argument("--max-prompt-length", type=float, required=True)
    parser.add_argument("--extra-context-ms", type=int, required=True)
    parser.add_argument("--extra-model-context-ms", type=int, required=True)
    parser.add_argument("--extra-right-ms", type=int, required=True)
    parser.add_argument("--fp16", action="store_true")
    parser.add_argument("--adaptive-diffusion", action="store_true")
    parser.add_argument("--gpu", type=int, default=0)
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    try:
        converter = StreamingSeedVc(args)
        write_json(
            b"J",
            {
                "type": "ready",
                "sample_rate": converter.stream_sample_rate,
                "block_frames": converter.stream_block_frames,
                "model_sample_rate": converter.model_sample_rate,
                "model": Path(args.checkpoint).stem,
                "device": str(converter.device),
                "diffusion_steps": converter.requested_diffusion_steps,
                "adaptive_diffusion": converter.adaptive_diffusion,
            },
        )
    except Exception as exc:
        write_json(b"E", {"type": "error", "message": str(exc)})
        return 1

    while True:
        message = read_message()
        if message is None:
            return 0
        kind, payload = message
        if kind == b"S":
            write_json(b"J", {"type": "stopped"})
            return 0
        if kind != b"A":
            write_json(b"E", {"type": "error", "message": "Unknown worker message type"})
            return 1
        try:
            output, metrics = converter.process(payload)
            write_message(b"R", output)
            write_json(b"J", metrics)
        except Exception as exc:
            write_json(
                b"E",
                {
                    "type": "error",
                    "message": str(exc),
                },
            )
            return 1


if __name__ == "__main__":
    raise SystemExit(main())
