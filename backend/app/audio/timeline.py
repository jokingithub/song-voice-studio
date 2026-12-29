from __future__ import annotations

from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path
from threading import Event

import numpy as np
import soundfile as sf

from ..schemas.timeline import Clip, Track
from .mixer import AudioMixer
from .tuning import tune_audio


# Integer frames per millisecond keep adjacent cuts aligned across source rates.
RATE = 48000
FRAMES_PER_MS = RATE // 1000
# RIFF has a 32-bit length field. Reserve space for the WAV header and metadata.
MAX_WAV_MS = (2**32 - 4096) // (FRAMES_PER_MS * 2 * 4)


@dataclass
class RenderTrack:
    track: Track
    clips: list[tuple[Clip, Path]]


def prepare_clip(samples: np.ndarray, rate: int, clip: Clip, cancel: Event | None) -> np.ndarray:
    frames = clip.duration_ms * FRAMES_PER_MS
    samples = AudioMixer._prepare(samples, rate, RATE)
    samples = AudioMixer._pad(samples[:frames], frames)
    samples = AudioMixer._to_channels(samples, 2).astype(np.float32, copy=False)
    samples = tune_audio(samples, RATE, clip.pitch_shift, clip.tuning, cancel)
    if not np.isfinite(samples).all():
        raise ValueError("片段包含无效采样")
    return samples


def _add_clip(block: np.ndarray, start: int, clip: Clip, path: Path) -> None:
    position = clip.position_ms * FRAMES_PER_MS
    duration = clip.duration_ms * FRAMES_PER_MS
    left = max(start, position)
    right = min(start + len(block), position + duration)
    if left >= right:
        return
    offset = left - position
    samples, rate = sf.read(path, start=offset, frames=right - left, always_2d=True, dtype="float32")
    if rate != RATE or samples.shape != (right - left, 2) or not np.isfinite(samples).all():
        raise ValueError("缓存片段的格式或时长异常")
    samples *= 10 ** (clip.gain_db / 20)
    # Fades run on the full clip's clock, even when a preview starts in the middle.
    if clip.fade_in_ms or clip.fade_out_ms:
        indexes = np.arange(offset, offset + len(samples))
        if clip.fade_in_ms:
            samples *= np.minimum(1, indexes / (clip.fade_in_ms * FRAMES_PER_MS - 1))[:, None]
        if clip.fade_out_ms:
            samples *= np.minimum(1, (duration - indexes - 1) / (clip.fade_out_ms * FRAMES_PER_MS - 1))[:, None]
    block[left - start : right - start] += samples


def mix_timeline(
    tracks: list[RenderTrack], output_dir: Path, start_ms: int, end_ms: int, export_stems: bool,
    cancel: Event | None,
) -> tuple[Path, dict[str, Path]]:
    """Write aligned stereo stems and their sum in bounded blocks, retaining float headroom."""
    mix_path = output_dir / "mix.wav"
    stem_paths = {}
    if export_stems:
        stem_paths = {item.track.id: output_dir / f"track_{i}.wav" for i, item in enumerate(tracks, 1)}
    with ExitStack() as stack:
        def writer(path: Path) -> sf.SoundFile:
            return stack.enter_context(sf.SoundFile(path, "w", RATE, 2, subtype="FLOAT"))

        mix = writer(mix_path)
        stems = {key: writer(path) for key, path in stem_paths.items()}
        stop = end_ms * FRAMES_PER_MS
        block_size = RATE * 2
        for start in range(start_ms * FRAMES_PER_MS, stop, block_size):
            bus = np.zeros((min(block_size, stop - start), 2), dtype=np.float32)
            for item in tracks:
                if cancel and cancel.is_set():
                    raise InterruptedError("任务已取消")
                track = item.track
                block = np.zeros_like(bus)
                for clip, path in item.clips:
                    _add_clip(block, start, clip, path)
                balance = np.array([min(1, 1 - track.pan), min(1, 1 + track.pan)])
                block *= balance * 10 ** (track.gain_db / 20)
                bus += block
                if export_stems:
                    stems[track.id].write(block)
            mix.write(bus)
    return mix_path, stem_paths
