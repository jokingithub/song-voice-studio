from __future__ import annotations

import os
import subprocess
import tempfile
import threading
import time
from contextvars import ContextVar
from pathlib import Path

from ..core.processes import terminate_process_tree


cancel_event: ContextVar[threading.Event | None] = ContextVar("cancel_event", default=None)


def run_inference(command: list[str], *, cwd: Path, env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    """Run in the engine's own Python, keeping a bounded diagnostic tail in memory."""
    cancel = cancel_event.get()
    timeout = int(os.getenv("SONG_VOICE_INFERENCE_TIMEOUT_SECONDS", "7200"))
    deadline = time.monotonic() + timeout
    if cancel and cancel.is_set():
        raise InterruptedError("任务已取消")
    with tempfile.TemporaryFile() as log, subprocess.Popen(
        command, cwd=cwd, env=env, stdout=log, stderr=subprocess.STDOUT,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        start_new_session=os.name != "nt",
    ) as process:
        while process.poll() is None:
            if cancel and cancel.is_set():
                terminate_process_tree(process)
                raise InterruptedError("任务已取消")
            if timeout > 0 and time.monotonic() >= deadline:
                terminate_process_tree(process)
                raise TimeoutError(f"推理超过 {timeout} 秒，已停止任务")
            try:
                process.wait(timeout=0.25)
            except subprocess.TimeoutExpired:
                continue
        log.seek(max(0, log.tell() - 16384))
        tail = log.read().decode("utf-8", errors="replace")
        return subprocess.CompletedProcess(command, process.returncode, tail, "")
