from __future__ import annotations

import tempfile
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf

from ..jobs.inference_process import cancel_event
from .video import ffmpeg


RATE = 48_000
SAMPLES_PER_MS = RATE // 1000


@dataclass(frozen=True)
class Take:
    line_id: str
    source: Path
    start_ms: int
    slot_ms: int
    duration_ms: int


def _tempo(factor: float) -> str:
    # Chained factors keep atempo within its pitch-preserving overlap-add range.
    filters = []
    while factor > 2:
        filters.append("atempo=2")
        factor /= 2
    while factor < 0.5:
        filters.append("atempo=0.5")
        factor *= 2
    filters.append(f"atempo={factor:.10f}")
    return ",".join(filters)


def _prepare_take(take: Take, output: Path, align: bool) -> int:
    filters = [f"aresample={RATE}"]
    if align and take.duration_ms != take.slot_ms:
        filters.extend(["apad=pad_dur=0.08", _tempo(take.duration_ms / take.slot_ms)])
    if align:
        length = take.slot_ms * SAMPLES_PER_MS
        filters.extend([f"apad=whole_len={length}", f"atrim=end_sample={length}"])
    ffmpeg(output, "-i", str(take.source), "-af", ",".join(filters), "-ac", "2", "-c:a", "pcm_f32le")
    return sf.info(output).frames


def _write_mix(path: Path, clips: list[tuple[int, int, Path, float]], frames: int) -> float:
    # Bound memory for long videos. Read only the overlapping part of each source.
    cancel = cancel_event.get()
    clips.sort(key=lambda clip: clip[0], reverse=True)
    active = []
    peak = 0.0
    with sf.SoundFile(path, "w", RATE, 2, format="RF64", subtype="FLOAT") as output:
        for start in range(0, frames, RATE * 5):
            if cancel and cancel.is_set():
                raise InterruptedError("配音渲染已取消")
            end = min(start + RATE * 5, frames)
            block = np.zeros((end - start, 2), dtype=np.float32)
            active = [clip for clip in active if clip[1] > start]
            while clips and clips[-1][0] < end:
                active.append(clips.pop())
            for begin, stop, source, gain in active:
                left, right = max(begin, start), min(stop, end)
                samples, _ = sf.read(source, start=left - begin, stop=right - begin, dtype="float32", always_2d=True)
                block[left - start:right - start] += samples * gain
            peak = max(peak, float(np.max(np.abs(block))))
            output.write(block)
    return peak


def render_audio(
    takes: list[Take], destination: Path, *, align: bool, background: Path | None,
    background_gain_db: float, video_duration_ms: int | None, script_duration_ms: int,
) -> None:
    with tempfile.TemporaryDirectory(dir=destination.parent) as folder:
        temporary = Path(folder)
        clips = []
        if background:
            audio = temporary / "background.wav"
            ffmpeg(audio, "-i", str(background), "-ar", str(RATE), "-ac", "2", "-c:a", "pcm_f32le", "-rf64", "auto")
            clips.append((0, sf.info(audio).frames, audio, 10 ** (background_gain_db / 20)))
        for index, take in enumerate(takes):
            audio = temporary / f"{index}.wav"
            frames = _prepare_take(take, audio, align)
            start = take.start_ms * SAMPLES_PER_MS
            clips.append((start, start + frames, audio, 1.0))
        if video_duration_ms:
            length = video_duration_ms * SAMPLES_PER_MS
        else:
            length = max(script_duration_ms * SAMPLES_PER_MS, max(clip[1] for clip in clips))
        combined = temporary / "mix.wav"
        peak = _write_mix(combined, clips, length)
        gain = 0.98 / peak if peak > 0.98 else 1.0
        ffmpeg(destination, "-i", str(combined), "-af", f"volume={gain}", "-c:a", "pcm_s24le", "-rf64", "auto")
