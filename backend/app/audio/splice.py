from __future__ import annotations

import math
import subprocess
from pathlib import Path
from threading import Event

import numpy as np
import soundfile as sf

from ..core.settings import find_ffmpeg_path
from .mixer import AudioMixer


def _tempo_executable() -> str:
    executable = find_ffmpeg_path()
    if executable:
        return executable
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except (ImportError, OSError, RuntimeError) as exc:
        raise ValueError("异速片段需要 FFmpeg 保持音高，请安装 FFmpeg 后重试") from exc


def _fit_segment(path: Path, sample_rate: int, channels: int, frames: int) -> np.ndarray:
    info = sf.info(path)
    if not info.frames:
        raise ValueError("变声片段没有音频内容")

    # A rate change alone should never run the time stretcher. Allow small
    # frame-count drift from the conversion engine and millisecond rounding.
    expected = round(info.frames * sample_rate / info.samplerate)
    if abs(expected - frames) > max(1, frames * 0.001):
        # Keep the requested pitch. Each atempo stage stays within [0.5, 2].
        tempo = info.frames * sample_rate / (info.samplerate * frames)
        stages = max(1, math.ceil(abs(math.log2(tempo))))
        filters = [f"atempo={tempo ** (1 / stages)}"] * stages
        filters.extend([f"aresample={sample_rate}", f"atrim=end_sample={frames}"])
        try:
            result = subprocess.run(
                [
                    _tempo_executable(), "-v", "error", "-nostdin", "-i", str(path),
                    "-af", ",".join(filters), "-f", "f32le", "pipe:1",
                ],
                capture_output=True, timeout=60, check=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except (OSError, subprocess.SubprocessError) as exc:
            raise ValueError("FFmpeg 无法在保持音高的情况下对齐片段，请检查 FFmpeg 或调整转换时长") from exc
        samples = np.frombuffer(result.stdout, dtype="<f4").reshape(-1, info.channels)
    else:
        samples, rate = sf.read(path, always_2d=True, dtype="float32")
        samples = AudioMixer._prepare(samples, rate, sample_rate)

    if not len(samples) or not np.isfinite(samples).all():
        raise ValueError("变声片段缺少有效采样")
    # atempo may end a fraction of a window early. Extend the tail inside the
    # selection only, leaving the next word at its original frame offset.
    if len(samples) < frames:
        samples = np.pad(samples, ((0, frames - len(samples)), (0, 0)), mode="reflect")
    return AudioMixer._to_channels(samples[:frames], channels).astype(np.float64)


def _copy_frames(source: sf.SoundFile, output: sf.SoundFile, frames: int, cancel: Event | None) -> None:
    # Float64 round-trips integer PCM up to 32 bits without rounding outside the edit.
    for block in source.blocks(blocksize=65536, frames=frames, dtype="float64", always_2d=True):
        if cancel and cancel.is_set():
            raise InterruptedError("任务已取消")
        output.write(block)


def splice_segment(
    base_path: Path,
    converted_path: Path,
    output_path: Path,
    *,
    start_ms: int,
    end_ms: int,
    crossfade_ms: int,
    cancel: Event | None = None,
) -> None:
    """Replace [start_ms, end_ms) on the base timeline with a fitted conversion."""
    with sf.SoundFile(base_path) as base:
        rate = base.samplerate
        start = round(start_ms * rate / 1000)
        end = min(base.frames, round(end_ms * rate / 1000))
        if not 0 <= start < end or end_ms > round(base.frames * 1000 / rate):
            raise ValueError("局部重做选段超出基准人声时长")
        fade = min(round(crossfade_ms * rate / 1000), (end - start) // 2)
        segment = _fit_segment(converted_path, rate, base.channels, end - start)
        if cancel and cancel.is_set():
            raise InterruptedError("任务已取消")
        with sf.SoundFile(output_path, "w", rate, base.channels, subtype=base.subtype) as output:
            _copy_frames(base, output, start, cancel)
            if fade:
                ramp = np.linspace(0, 1, fade)[:, None]
                left = base.read(fade, always_2d=True)
                base.seek(end - fade)
                right = base.read(fade, always_2d=True)
                segment[:fade] = left * (1 - ramp) + segment[:fade] * ramp
                segment[-fade:] = right * ramp + segment[-fade:] * (1 - ramp)
            base.seek(end)
            output.write(segment)
            _copy_frames(base, output, base.frames - end, cancel)
            if output.tell() != base.frames:
                raise ValueError("局部重做结果与基准人声的帧数不一致")
