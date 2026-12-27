from __future__ import annotations

import argparse
import contextlib
import json
import os
import sys
import struct
import time
from pathlib import Path

import numpy as np

from rvc_runner import _detect_model_version, _prepare_base_assets


MESSAGE_HEADER = struct.Struct("<cI")


def write_message(kind: bytes, payload: bytes = b"") -> None:
    output = sys.stdout.buffer
    output.write(MESSAGE_HEADER.pack(kind, len(payload)))
    output.write(payload)
    output.flush()


def write_json(kind: bytes, payload: dict) -> None:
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
    audio = np.asarray(audio, dtype=np.float32).reshape(-1)
    if target_length is None:
        target_length = max(1, round(audio.shape[0] * target_rate / source_rate))
    if audio.size == 0:
        return np.zeros(target_length, dtype=np.float32)
    if source_rate == target_rate and target_length == audio.shape[0]:
        return audio.astype(np.float32, copy=False)
    if audio.shape[0] == 1:
        return np.full(target_length, audio[0], dtype=np.float32)
    source_positions = np.arange(audio.shape[0], dtype=np.float64)
    target_positions = np.linspace(0, audio.shape[0] - 1, target_length)
    return np.interp(target_positions, source_positions, audio).astype(np.float32)


class StreamingRvc:
    def __init__(self, args: argparse.Namespace) -> None:
        import torch

        # PyTorch 2.6+ defaults torch.load(..., weights_only=True), which breaks
        # fairseq's legacy hubert_base.pt checkpoint loader unless weights_only=False.
        _orig_torch_load = torch.load

        def _compat_torch_load(*load_args, **load_kwargs):
            if "weights_only" not in load_kwargs:
                load_kwargs["weights_only"] = False
            return _orig_torch_load(*load_args, **load_kwargs)

        torch.load = _compat_torch_load  # type: ignore[assignment]

        import rvc_python
        import rvc_python.infer as infer_module

        self.torch = torch
        if torch.cuda.is_available():
            # Streaming keeps the model input shape fixed for a session, so
            # let cuDNN cache the fastest convolution algorithms once during
            # warmup. TF32 is only used where the operation supports it and
            # does not change the half-precision RVC weights.
            torch.backends.cudnn.benchmark = True
            torch.backends.cudnn.allow_tf32 = True
            torch.backends.cuda.matmul.allow_tf32 = True
            # The upstream offline pipeline clears the CUDA allocator after
            # every chunk. That forces synchronization and hurts streaming
            # throughput. This worker owns the process and keeps the model
            # resident, so allocator cleanup is unnecessary between frames.
            torch.cuda.empty_cache = lambda: None
        rmvpe_jit = os.getenv("SONG_VOICE_RVC_RMVPE_JIT")
        if rmvpe_jit is None:
            rmvpe_jit = "1" if torch.cuda.is_available() else "0"
        package_root = Path(rvc_python.__file__).resolve().parent
        _prepare_base_assets(package_root, Path(args.base_model_root).resolve())
        infer_module.download_rvc_models = lambda _lib_dir: None

        device = args.device
        if device == "auto":
            device = "cuda:0" if torch.cuda.is_available() else "cpu"
        self.device = device
        model_path = Path(args.model).resolve()
        version = _detect_model_version(model_path)
        with contextlib.redirect_stdout(sys.stderr):
            self.rvc = infer_module.RVCInference(
                device=device,
                model_path=str(model_path),
                index_path=args.index,
                version=version,
            )
            self.rvc.set_params(
                f0method=args.f0_method,
                f0up_key=args.pitch_shift,
                index_rate=args.index_rate,
                filter_radius=3,
                resample_sr=0,
                rms_mix_rate=0.25,
                protect=args.protect,
            )

        self.vc = self.rvc.vc
        if rmvpe_jit == "1":
            from rvc_python.lib import rmvpe as rmvpe_module

            original_rmvpe_init = rmvpe_module.RMVPE.__init__

            def _jit_rmvpe_init(instance, model_path, is_half, device=None, use_jit=False):
                try:
                    original_rmvpe_init(instance, str(model_path), is_half, device, use_jit=True)
                except Exception as exc:
                    print(f"RMVPE JIT unavailable, falling back to eager model: {exc}", file=sys.stderr)
                    original_rmvpe_init(instance, str(model_path), is_half, device, use_jit=False)

            rmvpe_module.RMVPE.__init__ = _jit_rmvpe_init
        self.model_sample_rate = int(self.vc.tgt_sr)
        self.stream_sample_rate = int(args.sample_rate)
        self.stream_block_frames = round(self.stream_sample_rate * args.block_ms / 1000)
        self.context_frames = round(self.stream_sample_rate * args.context_ms / 1000)
        self.right_context_frames = round(self.stream_sample_rate * args.right_context_ms / 1000)
        self.model_context_frames = round(16000 * args.context_ms / 1000)
        self.model_block_frames = round(16000 * args.block_ms / 1000)
        self.model_right_context_frames = round(16000 * args.right_context_ms / 1000)
        self.crossfade_frames = round(self.stream_sample_rate * args.crossfade_ms / 1000)
        self.block_time = args.block_ms / 1000
        self.file_index = str(args.index or "")
        self.frame_index = -1
        self.history = np.zeros(self.context_frames, dtype=np.float32)
        self._cached_faiss_index = None
        self._cached_faiss_vectors = None
        self._prepare_index_cache()

        # Load HuBERT before announcing ready so the first microphone block does
        # not pay the one-time feature extractor initialization cost.
        from rvc_python.modules.vc.utils import load_hubert

        with contextlib.redirect_stdout(sys.stderr):
            self.vc.hubert_model = load_hubert(self.vc.config, self.vc.lib_dir)
            self._convert_window(
                np.zeros(
                    self.context_frames + self.stream_block_frames + self.right_context_frames,
                    dtype=np.float32,
                )
            )
        self.frame_index = 0

    def _prepare_index_cache(self) -> None:
        if not self.file_index or self.rvc.index_rate <= 0 or not Path(self.file_index).is_file():
            return
        try:
            faiss_module = self.vc.pipeline.pipeline.__globals__["faiss"]
            original_read_index = faiss_module.read_index
            index_path = Path(self.file_index).resolve()
            base_index = original_read_index(str(index_path))
            vectors = base_index.reconstruct_n(0, base_index.ntotal)

            class CachedIndex:
                def __init__(self, wrapped, cached_vectors):
                    self.wrapped = wrapped
                    self.ntotal = wrapped.ntotal
                    self.cached_vectors = cached_vectors

                def search(self, *args, **kwargs):
                    return self.wrapped.search(*args, **kwargs)

                def reconstruct_n(self, *_args, **_kwargs):
                    return self.cached_vectors

            cached_index = CachedIndex(base_index, vectors)
            self._cached_faiss_index = cached_index
            self._cached_faiss_vectors = vectors

            def read_index(path):
                try:
                    if Path(path).resolve() == index_path:
                        return cached_index
                except (OSError, TypeError, ValueError):
                    pass
                return original_read_index(path)

            faiss_module.read_index = read_index
        except Exception as exc:
            print(f"RVC index cache unavailable: {exc}", file=sys.stderr)

    def _convert_window(self, window: np.ndarray) -> np.ndarray:
        model_input = resample_audio(
            window,
            self.stream_sample_rate,
            16000,
            target_length=self.model_context_frames + self.model_block_frames + self.model_right_context_frames,
        )
        times = [0.0, 0.0, 0.0]
        input_path = f"realtime_rvc_frame_{self.frame_index}"
        with self.torch.inference_mode(), contextlib.redirect_stdout(sys.stderr):
            output = self.vc.pipeline.pipeline(
                self.vc.hubert_model,
                self.vc.net_g,
                0,
                model_input,
                input_path,
                times,
                self.rvc.f0up_key,
                self.rvc.f0method,
                self.file_index,
                self.rvc.index_rate,
                self.vc.if_f0,
                self.rvc.filter_radius,
                self.vc.tgt_sr,
                self.rvc.resample_sr,
                self.rvc.rms_mix_rate,
                self.vc.version,
                self.rvc.protect,
                None,
            )
        self._last_pipeline_times = times

        converted = np.asarray(output)
        if np.issubdtype(converted.dtype, np.integer):
            converted = converted.astype(np.float32) / 32768.0
        else:
            converted = converted.astype(np.float32, copy=False)
        start = round(self.model_context_frames * self.model_sample_rate / 16000)
        end = round((self.model_context_frames + self.model_block_frames) * self.model_sample_rate / 16000)
        if converted.shape[0] < end:
            converted = np.pad(converted, (0, end - converted.shape[0]))
        block = converted[start:end]
        return resample_audio(block, self.model_sample_rate, self.stream_sample_rate, self.stream_block_frames)

    def process(self, payload: bytes) -> tuple[bytes, dict]:
        if len(payload) % 4:
            raise ValueError("Audio frame must contain little-endian float32 samples")
        audio = np.frombuffer(payload, dtype="<f4").astype(np.float32, copy=False)
        if audio.size != self.stream_block_frames:
            raise ValueError(
                f"Expected {self.stream_block_frames} samples per frame, received {audio.size}"
            )

        right_context = audio[-self.right_context_frames :] if self.right_context_frames else np.zeros(0, dtype=np.float32)
        window = np.concatenate((self.history, audio, right_context))
        started_at = time.perf_counter()
        converted = self._convert_window(window)
        self.history = np.concatenate((self.history, audio))[-self.context_frames :]

        elapsed_ms = (time.perf_counter() - started_at) * 1000
        metrics = {
            "type": "metrics",
            "frame_index": self.frame_index,
            "inference_ms": round(elapsed_ms, 1),
            "block_ms": round(self.block_time * 1000, 1),
            "sample_rate": self.stream_sample_rate,
            "samples": self.stream_block_frames,
            "context_ms": round(self.context_frames * 1000 / self.stream_sample_rate, 1),
            "hubert_ms": round(self._last_pipeline_times[0] * 1000, 1),
            "f0_ms": round(self._last_pipeline_times[1] * 1000, 1),
            "synth_ms": round(self._last_pipeline_times[2] * 1000, 1),
        }
        self.frame_index += 1
        return np.clip(converted, -1.0, 1.0).astype("<f4", copy=False).tobytes(), metrics

    def reset_stream(self) -> None:
        self.history.fill(0)
        self.frame_index = 0


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--index", default="")
    parser.add_argument("--base-model-root", required=True)
    parser.add_argument("--sample-rate", type=int, required=True)
    parser.add_argument("--block-ms", type=int, required=True)
    parser.add_argument("--crossfade-ms", type=int, required=True)
    parser.add_argument("--context-ms", type=int, required=True)
    parser.add_argument("--right-context-ms", type=int, required=True)
    parser.add_argument("--f0-method", default="rmvpe")
    parser.add_argument("--pitch-shift", type=int, default=0)
    parser.add_argument("--index-rate", type=float, default=0.0)
    parser.add_argument("--protect", type=float, default=0.33)
    parser.add_argument("--device", default="auto")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    try:
        with contextlib.redirect_stdout(sys.stderr):
            converter = StreamingRvc(args)
        write_json(
            b"J",
            {
                "type": "ready",
                "engine": "rvc",
                "mode": "realtime",
                "sample_rate": converter.stream_sample_rate,
                "block_frames": converter.stream_block_frames,
                "model_sample_rate": converter.model_sample_rate,
                "model": Path(args.model).stem,
                "device": str(converter.device),
                "context_ms": args.context_ms,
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
        if kind == b"N":
            converter.reset_stream()
            write_json(b"J", {"type": "reset"})
            continue
        if kind != b"A":
            write_json(b"E", {"type": "error", "message": "Unknown worker message type"})
            return 1
        try:
            output, metrics = converter.process(payload)
            write_message(b"R", output)
            write_json(b"J", metrics)
        except Exception as exc:
            write_json(b"E", {"type": "error", "message": str(exc)})
            return 1


if __name__ == "__main__":
    raise SystemExit(main())
