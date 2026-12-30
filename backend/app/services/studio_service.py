from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf

from ..audio.analysis import analyze
from ..audio.studio import check_cancelled, loudness, match_loudness, read_audio, restore, slice_ranges
from ..core.database import Database, utc_now
from ..core.storage import Storage
from ..engines.separator.studio import split_stems


def studio_input(database: Database, storage: Storage, project_id: str, artifact_id: str) -> dict:
    item = database.get_project_artifact(project_id, artifact_id)
    if not item or not storage.path_for_key(item["storage_key"]).is_file():
        raise LookupError("找不到本项目的当前音频素材")
    if item["kind"] in {"model", "subtitle", "video"}:
        raise ValueError("请选择音频素材")
    return item


def _write(storage: Storage, project_id: str, path: Path, kind: str, samples: np.ndarray, rate: int) -> dict:
    check_cancelled()
    if not np.isfinite(samples).all():
        raise ValueError("输出含无效采样，请检查输入电平")
    sf.write(path, samples, rate, subtype="FLOAT")
    return storage.describe_file(path, project_id=project_id, kind=kind)


def run_studio_job(
    database: Database, storage: Storage, engine: None, project_id: str, job_id: str, request_data: dict,
    *, operation: str, source: Path, comparison: Path | None = None,
) -> None:
    stages = {
        "analysis": ("analyzing", "分析音高、音色与录音质量"),
        "restoration": ("restoring", "处理音频并匹配试听响度"),
        "stems": ("separating", "加载分轨模型，首次使用会下载权重"),
        "slicing": ("slicing", "按静音间隙切片"),
    }
    stage, message = stages[operation]
    database.update_job(job_id, status="running", stage=stage, progress=5, message=message, started_at=utc_now())
    start = request_data.get("start_ms", 0)
    samples, rate = read_audio(source, start, request_data.get("end_ms"))
    check_cancelled()
    database.update_job(job_id, progress=20)
    if operation == "analysis":
        other = read_audio(comparison) if comparison else None
        stats = analyze(samples, rate, start, other)
        stats["artifact_id"] = request_data["artifact_id"]
        stats["compare_artifact_id"] = request_data.get("compare_artifact_id")
        database.complete_job(job_id, {}, "分析完成", metrics=stats)
        return

    directory = storage.project_dir(project_id) / operation / job_id
    directory.mkdir(parents=True, exist_ok=True)
    outputs = {}
    if operation == "restoration":
        before = loudness(samples, rate)
        processed, frequency = restore(samples, rate, request_data)
        database.update_job(job_id, progress=80)
        matched = match_loudness(processed, frequency, before)
        for label, data, sr in [("original", samples, rate), ("processed", processed, frequency), ("matched", matched, frequency)]:
            outputs[f"{label}_artifact_id"] = _write(storage, project_id, directory / f"{label}.wav", "processed", data, sr)
        database.complete_job(job_id, outputs, "修复完成", metrics={
            "input_lufs": before, "output_lufs": loudness(processed, frequency),
            "matched_lufs": loudness(matched, frequency), "settings": request_data,
        })
    elif operation == "stems":
        mode = request_data["mode"]
        names = split_stems(samples, rate, mode, directory)
        for name in names:
            check_cancelled()
            outputs[name] = storage.describe_file(directory / f"{name}.wav", project_id=project_id, kind="stem")
        engines = {"band": "HTDemucs", "vocals": "MDX KARA 2", "all": "HTDemucs + MDX KARA 2"}
        database.complete_job(job_id, outputs, "分轨完成", metrics_builder=lambda ids: {
            "engine": engines[mode], "stems": [{"name": key, "artifact_id": value} for key, value in ids.items()],
        })
    else:
        ranges = slice_ranges(samples, rate, request_data)
        for i, (first, last) in enumerate(ranges):
            path = directory / f"clip_{i + 1:04d}.wav"
            outputs[str(i)] = _write(storage, project_id, path, "slice", samples[first:last], rate)
            if i % 10 == 0:
                database.update_job(job_id, progress=20 + round(75 * (i + 1) / len(ranges)))
        database.complete_job(job_id, outputs, "切片完成" if ranges else "没有超过阈值的有效片段", metrics_builder=lambda ids: {
            "slices": [
                {"start_ms": round(first * 1000 / rate), "end_ms": round(last * 1000 / rate), "artifact_id": ids[str(i)]}
                for i, (first, last) in enumerate(ranges)
            ],
        })
