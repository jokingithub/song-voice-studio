from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

from ..core.settings import find_ffmpeg_path
from ..jobs.inference_process import run_inference


def ffmpeg(destination: Path, *args: str) -> None:
    binary = find_ffmpeg_path()
    if not binary:
        raise FileNotFoundError("请先安装 FFmpeg 并将其加入 PATH")
    command = [binary, "-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file,pipe", *args, str(destination)]
    result = run_inference(command, cwd=destination.parent, env=os.environ.copy())
    if result.returncode or not destination.is_file() or not destination.stat().st_size:
        raise ValueError(f"FFmpeg 处理失败，{result.stdout[-1000:]}")


def _video_input(path: Path) -> list[str]:
    # Force a local container demuxer for uploaded files, including during probing.
    demuxer = {".mp4": "mov", ".mkv": "matroska"}[path.suffix.lower()]
    return ["-f", demuxer, "-i", str(path)]


def video_duration(video: Path) -> int:
    probe = shutil.which("ffprobe")
    if not probe:
        raise FileNotFoundError("请将 FFprobe 和 FFmpeg 一起安装")
    result = run_inference(
        [probe, "-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "V:0",
         "-show_entries", "stream=duration,width,height:format=duration", "-of", "json", *_video_input(video)],
        cwd=video.parent, env=os.environ.copy(),
    )
    if result.returncode:
        raise ValueError(f"无法读取视频，请检查 MP4 或 MKV 文件。{result.stdout[-500:]}")
    data = json.loads(result.stdout)
    if not data.get("streams") or not data["streams"][0].get("width"):
        raise ValueError("上传文件中没有有效的视频轨道")
    seconds = data["streams"][0].get("duration") or data["format"].get("duration")
    if not seconds or float(seconds) <= 0:
        raise ValueError("无法确定视频时长")
    return round(float(seconds) * 1000)


def extract_audio(video: Path, destination: Path, duration_ms: int) -> None:
    # Honor delayed first audio packets and discontinuities before separating stems.
    ffmpeg(
        destination, *_video_input(video), "-map", "0:a:0", "-vn", "-af", "aresample=async=1:first_pts=0,apad",
        "-t", f"{duration_ms / 1000:.3f}", "-ar", "44100", "-ac", "2", "-c:a", "pcm_s24le", "-rf64", "auto",
    )


def mux_video(video: Path, audio: Path, subtitles: Path, output: Path, duration_ms: int) -> None:
    is_mp4 = output.suffix.lower() == ".mp4"
    # AAC priming is represented by edit lists in MP4. MKV would include the
    # extra samples on playback, so use lossless FLAC there instead.
    audio_options = ["-c:a", "aac", "-b:a", "192k"] if is_mp4 else ["-c:a", "flac"]
    ffmpeg(
        output, *_video_input(video), "-i", str(audio), "-i", str(subtitles),
        "-map", "0:V:0", "-map", "1:a:0", "-map", "2:s:0", "-c:v", "copy", *audio_options,
        "-c:s", "mov_text" if is_mp4 else "srt", "-t", f"{duration_ms / 1000:.3f}",
        *(["-movflags", "+faststart"] if is_mp4 else []),
    )
