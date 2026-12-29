"""Neural studio tools. Model dependencies are loaded only when requested."""
from __future__ import annotations

import os
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import fft, signal

from ...audio.mixer import AudioMixer
from ...audio.studio import check_cancelled
from ...core.paths import WORKERS_ROOT
from ...core.settings import RUNTIME_ROOT
from ...jobs.inference_process import run_inference
from ...model_management.studio import studio_asset


RATE = 44100


def _session(name: str):
    try:
        import onnxruntime as ort
    except ImportError as exc:
        raise RuntimeError("音频修复与和声分离需要安装 onnxruntime") from exc
    options = ort.SessionOptions()
    options.intra_op_num_threads = min(6, os.cpu_count() or 1)
    options.enable_cpu_mem_arena = False
    return ort.InferenceSession(str(studio_asset(name)), options, providers=["CPUExecutionProvider"])


def voicefixer(samples: np.ndarray, rate: int) -> tuple[np.ndarray, int]:
    """Run VoiceFixer's analysis and vocoder graphs, trimming context at the input sample grid."""
    analysis, vocoder = _session("analysis.onnx"), _session("vocoder.onnx")
    audio = AudioMixer._prepare(samples, rate, RATE)
    output = np.zeros_like(audio)
    window = signal.windows.hann(2048, sym=False).astype(np.float32)
    for start in range(0, len(audio), 8 * RATE):
        offset = max(0, start - RATE // 2)
        stop = min(len(audio), start + 8 * RATE)
        for i, channel in enumerate(audio[offset:stop + RATE // 2].T):
            check_cancelled()
            if np.max(np.abs(channel)) < 1e-6:
                continue
            # Include a half-second of context at internal boundaries. The U-Net needs
            # at least one full downsampling window for very short syllables.
            padded = np.pad(channel, (0, max(0, RATE - len(channel))))
            frames = np.lib.stride_tricks.sliding_window_view(np.pad(padded, 1024, mode="reflect"), 2048)[::441]
            spectrum = np.abs(fft.rfft(frames * window, axis=1))
            log_mel = analysis.run(["mel"], {"sp": spectrum[None, None]})[0]
            mel = np.power(10.0, np.minimum(log_mel, 5))
            if mel.shape[2] % 2:
                mel = np.pad(mel, ((0, 0), (0, 0), (0, 1), (0, 0)))
            decoded = vocoder.run(["wav"], {"mel": mel})[0].ravel()
            left = (len(decoded) - len(padded)) // 2 + start - offset
            output[start:stop, i] = decoded[left:left + stop - start]
    output /= max(1.0, float(np.max(np.abs(output))))
    return output, RATE


def _backing_vocal(stereo: np.ndarray) -> np.ndarray:
    """MDX KARA 2 estimates the residual accompaniment (backing vocals on an isolated voice)."""
    model = _session("UVR_MDXNET_KARA_2.onnx")
    window, hop = 5120, 1024
    size = 255 * hop
    context = 16 * hop
    step = size - 2 * context
    output = np.empty_like(stereo)
    for start in range(0, len(stereo), step):
        check_cancelled()
        left = max(0, start - context)
        block = stereo[left:start + step + context].T
        pad = max(0, context - start)
        block = np.pad(block, ((0, 0), (pad, size - len(block[0]) - pad)))
        _, _, stft = signal.stft(block, nperseg=window, noverlap=window - hop, padded=False)
        stft *= window / 2
        features = np.stack([stft.real, stft.imag], axis=1).reshape(1, 4, -1, 256)[:, :, :2048].copy()
        features[:, :, :3] = 0
        estimate = model.run(["output"], {"input": features})[0].reshape(2, 2, 2048, 256)
        stft.fill(0)
        stft[:, :2048] = (estimate[:, 0] + 1j * estimate[:, 1]) * (1.065 * 2 / window)
        _, reconstructed = signal.istft(stft, nperseg=window, noverlap=window - hop)
        length = min(step, len(stereo) - start)
        output[start:start + length] = reconstructed.T[context:context + length]
    return output


def split_stems(samples: np.ndarray, rate: int, mode: str, directory: Path) -> list[str]:
    stereo = AudioMixer._to_channels(AudioMixer._prepare(samples, rate, RATE), 2)
    names = []
    if mode != "vocals":
        source = directory / "input.wav"
        sf.write(source, stereo, RATE, subtype="FLOAT")
        try:
            result = run_inference([
                os.environ.get("SONG_VOICE_DEMUCS_PYTHON") or sys.executable,
                str(WORKERS_ROOT / "studio_demucs.py"), str(studio_asset("955717e8.safetensors")),
                str(source), str(RUNTIME_ROOT / "tools" / "stems"),
            ], cwd=directory, env={**os.environ, "PYTHONUTF8": "1"})
            if result.returncode:
                raise RuntimeError(f"HTDemucs 分轨失败，请检查分轨环境。{result.stdout[-400:]}")
        finally:
            source.unlink(missing_ok=True)
        names = ["vocals", "drums", "bass", "other"]
    if mode != "band":
        if mode == "all":
            stereo, _ = sf.read(directory / "vocals.wav", dtype="float32", always_2d=True)
        backing = _backing_vocal(stereo)
        sf.write(directory / "backing.wav", backing, RATE, subtype="FLOAT")
        sf.write(directory / "lead.wav", stereo - backing, RATE, subtype="FLOAT")
        names.extend(["lead", "backing"])
    return names
