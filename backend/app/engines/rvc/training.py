"""Run the trainer and checkpoint checks under the configured RVC interpreter."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
from collections.abc import Callable
from pathlib import Path

from ...core.paths import WORKERS_ROOT
from ...core.processes import terminate_process_tree
from ...core.settings import ensure_bundled_tools_on_path
from ...jobs.inference_process import cancel_event, run_inference
from .engine import RvcEngine


def _environment(engine: RvcEngine) -> dict[str, str]:
    if not engine.python_executable.is_file():
        raise FileNotFoundError("请先在模型管理中安装 RVC 环境")
    ensure_bundled_tools_on_path()
    return dict(os.environ, PYTHONUTF8="1", PYTHONUNBUFFERED="1", PYTHONDONTWRITEBYTECODE="1")


def _base(engine: RvcEngine) -> Path:
    if not engine._base_assets_ready():
        raise FileNotFoundError("请先在模型管理中安装 RVC 的 HuBERT 与 RMVPE 基础资源")
    if all((engine.base_model_root / name).is_file() for name in ("hubert_base.pt", "rmvpe.pt")):
        return engine.base_model_root
    return engine.model_root


def _command(engine: RvcEngine, work: Path, request: dict) -> list[str]:
    request_file = work / "request.json"
    request["parent_pid"] = os.getpid()
    request_file.write_text(json.dumps(request, ensure_ascii=False), encoding="utf-8")
    return [str(engine.python_executable), str(WORKERS_ROOT / "rvc_train.py"), str(request_file)]


def train(
    engine: RvcEngine, work: Path, root: Path, request: dict, paths: list[Path],
    report: Callable[[dict], None],
) -> dict:
    payload = {
        **request, "action": "train", "base": str(_base(engine)), "root": str(root),
        "pretrained_dir": str(engine.base_model_root / "pretrained_v2"),
        "clips": [str(path) for path in paths],
    }
    command = _command(engine, work, payload)
    cancel = cancel_event.get()
    progress = work / "progress.json"
    last = None
    # Training can legitimately outlast the inference timeout. The worker emits
    # atomic progress snapshots and logs to a file so neither pipe can fill up.
    with tempfile.TemporaryFile() as log, subprocess.Popen(
        command, cwd=work, env=_environment(engine), stdout=log, stderr=subprocess.STDOUT,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        start_new_session=os.name != "nt",
    ) as process:
        try:
            while process.poll() is None:
                if cancel and cancel.is_set():
                    raise InterruptedError("训练已停止，已保存的检查点可以续训")
                if progress.is_file():
                    snapshot = json.loads(progress.read_text(encoding="utf-8"))
                    if snapshot != last:
                        report(snapshot)
                        last = snapshot
                try:
                    process.wait(timeout=0.25)
                except subprocess.TimeoutExpired:
                    continue
        finally:
            terminate_process_tree(process)
            # A cancelled write never becomes a resumable checkpoint.
            for partial in root.glob(".saving-*"):
                shutil.rmtree(partial, ignore_errors=True)
            (root / "voice.partial").unlink(missing_ok=True)
            if not any(root.glob("*/state.pt")):
                (root / "voice.index").unlink(missing_ok=True)
            for partial in Path(payload["pretrained_dir"]).glob(f".{work.name}-*.part"):
                partial.unlink(missing_ok=True)
        if process.returncode:
            log.seek(max(0, log.tell() - 4096))
            details = log.read().decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"RVC 训练失败，请检查训练环境与显存。{details[-1000:]}")
    final = json.loads(progress.read_text(encoding="utf-8"))["metrics"]
    if final["epoch"] != request["epochs"] or final["epoch"] not in final["checkpoints"]:
        raise RuntimeError("训练过程提前结束，未生成最终轮次的检查点")
    return final


def validate_checkpoint(engine: RvcEngine, work: Path, root: Path, job_id: str, epoch: int) -> None:
    request = {"action": "validate", "job_id": job_id, "epoch": epoch, "root": str(root)}
    result = run_inference(_command(engine, work, request), cwd=work, env=_environment(engine))
    if result.returncode:
        raise ValueError(f"RVC 训练权重或索引校验失败。{result.stdout[-800:]}")


def listen(engine: RvcEngine, work: Path, root: Path, epoch: int, source: Path) -> Path:
    output = work / "listen.wav"
    command = [
        str(engine.python_executable), str(engine.runner_path),
        "--source", str(source), "--output", str(output),
        "--model", str(root / str(epoch) / "voice.pth"),
        "--index", str(root / "voice.index"), "--index-rate", "0.33",
        "--device", os.getenv("SONG_VOICE_RVC_DEVICE", "auto"),
        "--base-model-root", str(_base(engine)),
    ]
    result = run_inference(command, cwd=work, env=_environment(engine))
    if result.returncode or not output.is_file():
        raise RuntimeError(f"检查点试听失败。{result.stdout[-800:]}")
    return output
