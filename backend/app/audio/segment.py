from __future__ import annotations

from pathlib import Path

import soundfile as sf


class PreviewSegmentError(ValueError):
    pass


def extract_audio_segment(
    source_path: Path,
    output_path: Path,
    *,
    start_ms: int,
    end_ms: int,
) -> tuple[int, int]:
    try:
        info = sf.info(source_path)
    except Exception as exc:
        raise PreviewSegmentError(f"无法读取试听音频：{source_path.name}") from exc

    duration_ms = round(info.duration * 1000)
    if start_ms >= duration_ms:
        raise PreviewSegmentError(f"试听起点超出人声时长，当前时长为 {duration_ms} ms")
    if end_ms > duration_ms:
        raise PreviewSegmentError(f"试听终点超出人声时长，当前时长为 {duration_ms} ms")
    if end_ms <= start_ms:
        raise PreviewSegmentError("试听终点必须晚于试听起点")

    start_frame = round(start_ms * info.samplerate / 1000)
    end_frame = round(end_ms * info.samplerate / 1000)
    audio, sample_rate = sf.read(
        source_path,
        start=start_frame,
        stop=end_frame,
        always_2d=True,
        dtype="float32",
    )
    if audio.shape[0] == 0:
        raise PreviewSegmentError("选取的试听片段没有音频内容")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(output_path, audio, sample_rate, subtype=info.subtype)
    return start_ms, end_ms
