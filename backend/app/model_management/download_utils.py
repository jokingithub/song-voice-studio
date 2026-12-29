from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any


def staged_download(downloaded: str | Path, temporary_root: Path) -> Path:
    """Only move files owned by this download, never a shared SDK cache entry."""
    source = Path(downloaded)
    if not source.is_file() or not source.stat().st_size:
        raise RuntimeError(f"模型下载结果为空：{source.name}")
    if not source.is_symlink() and source.resolve().is_relative_to(temporary_root.resolve()):
        return source
    return Path(shutil.copy2(source, temporary_root / f"{source.name}.part"))


def download_with_fallback(
    *,
    model_root: Path,
    primary_source: str,
    primary_steps: tuple[dict[str, Any], ...],
    fallback_source: str | None = None,
    fallback_steps: tuple[dict[str, Any], ...] = (),
    progress_callback: Any | None = None,
) -> str:
    try:
        _download_steps(primary_source, primary_steps, model_root, progress_callback)
        return primary_source
    except Exception as primary_error:
        if not fallback_source or not fallback_steps:
            raise
        try:
            if progress_callback:
                progress_callback(0.0)
            _download_steps(fallback_source, fallback_steps, model_root, progress_callback)
            return fallback_source
        except Exception as fallback_error:
            raise RuntimeError(
                f"{primary_source} 下载失败，{fallback_source} 回退也失败。"
                f" 首次错误: {primary_error}; 回退错误: {fallback_error}"
            ) from fallback_error


def _download_steps(
    source: str,
    steps: tuple[dict[str, Any], ...],
    model_root: Path,
    progress_callback: Any | None,
) -> None:
    if source == "modelscope":
        try:
            from modelscope import snapshot_download
        except ImportError as exc:
            raise RuntimeError("ModelScope SDK is not installed in the backend environment") from exc
        downloader = snapshot_download
    elif source == "huggingface":
        try:
            from huggingface_hub import snapshot_download
        except ImportError as exc:
            raise RuntimeError("Hugging Face Hub SDK is not installed in the backend environment") from exc
        downloader = snapshot_download
    else:
        raise ValueError(f"Unsupported model download source: {source}")

    total_steps = len(steps)
    for index, step in enumerate(steps):
        if progress_callback:
            progress_callback(round(index / total_steps * 100, 1))
        downloader(
            step["repo_id"],
            local_dir=str((model_root / step["local_dir"]).resolve()),
            allow_patterns=list(step["allow_patterns"]),
        )
        if progress_callback:
            progress_callback(round((index + 1) / total_steps * 100, 1))
