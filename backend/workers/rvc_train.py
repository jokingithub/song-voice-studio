"""Run RVC feature extraction, GAN training and checkpoint validation in isolation."""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import threading
import time
from pathlib import Path


def _watch_parent(pid: int) -> None:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from app.core.processes import is_process_alive

    while is_process_alive(pid):
        time.sleep(2)
    os._exit(1)


def train(request: dict, work: Path, root: Path) -> None:
    import torch

    if __package__:
        from .training_data import extract
        from .training_model import Trainer
    else:
        from training_data import extract
        from training_model import Trainer

    preferred = os.environ.get("SONG_VOICE_RVC_DEVICE", "auto")
    if preferred == "auto":
        preferred = "cuda:0" if torch.cuda.is_available() else "cpu"
    device = torch.device(preferred)
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    torch.manual_seed(1234)
    if device.type == "cuda":
        torch.cuda.set_device(device)
        torch.backends.cuda.matmul.allow_tf32 = True
        torch.backends.cudnn.allow_tf32 = True
    root.mkdir(parents=True, exist_ok=True)
    epochs = request["epochs"]
    batch_size = request["batch_size"]
    metrics = {"epoch": 0, "epochs": epochs, "losses": [], "checkpoints": [], "device": str(device)}

    def report(message: str, progress: int, eta: float | None = None):
        metrics["eta_seconds"] = round(eta) if eta is not None else None
        metrics["vram_mb"] = round(torch.cuda.max_memory_allocated(device) / 1048576) if device.type == "cuda" else 0
        snapshot = {"message": message, "progress": progress, "metrics": metrics}
        pending = work / "progress.part"
        pending.write_text(json.dumps(snapshot, ensure_ascii=False, allow_nan=False), encoding="utf-8")
        # Windows can briefly deny replacement while the backend reads a snapshot.
        for attempt in range(5):
            try:
                pending.replace(work / "progress.json")
                break
            except PermissionError:
                if attempt == 4:
                    raise
                time.sleep(0.02)

    def extracting(number: int, total: int):
        report(f"提取 F0 和 HuBERT 特征 {number}/{total}", 3 + 12 * number // total)

    report("加载 HuBERT 与 RMVPE", 2)
    dataset = extract(request["clips"], Path(request["base"]), work, root / "voice.index", device, extracting)
    if device.type == "cuda":
        torch.cuda.empty_cache()
    report("恢复训练状态" if request.get("resume_path") else "校验并加载 RVC v2 40k 训练底模", 16)
    trainer = Trainer(device, request, work)
    metrics.update(epoch=trainer.epoch, losses=trainer.losses)
    started = time.monotonic()
    batches = math.ceil(len(dataset) / batch_size)
    total_steps = batches * (epochs - trainer.epoch)
    step = 0
    for epoch in range(trainer.epoch + 1, epochs + 1):
        order = torch.randperm(len(dataset)).tolist()
        total_loss = 0.0
        for offset in range(0, len(order), batch_size):
            selected = [dataset[i] for i in order[offset:offset + batch_size]]
            total_loss += trainer.train_batch(selected) * len(selected)
            step += 1
            eta = (time.monotonic() - started) * (total_steps - step) / step
            report(f"训练第 {epoch}/{epochs} 轮，批次 {offset // batch_size + 1}/{batches}", 17 + 80 * step // total_steps, eta)
        trainer.epoch = epoch
        trainer.losses.append({"epoch": epoch, "loss": round(total_loss / len(order), 6)})
        metrics["epoch"] = epoch
        if epoch % request["save_every"] == 0 or epoch == epochs:
            trainer.save(request, root)
            metrics["checkpoints"].append(epoch)
        report(f"已完成第 {epoch}/{epochs} 轮", 17 + 80 * step // total_steps, eta)


def main() -> None:
    parser = argparse.ArgumentParser(description="RVC v2 voice training")
    parser.add_argument("request", type=Path)
    args = parser.parse_args()
    request = json.loads(args.request.read_text(encoding="utf-8"))
    if request.get("parent_pid"):
        threading.Thread(target=_watch_parent, args=(request["parent_pid"],), daemon=True).start()
    root = Path(request["root"])
    if request["action"] == "validate":
        if __package__:
            from .training_model import validate_checkpoint
        else:
            from training_model import validate_checkpoint
        validate_checkpoint(root / str(request["epoch"]) / "voice.pth", root / "voice.index",
                            request["job_id"], request["epoch"])
    else:
        train(request, args.request.parent, root)


if __name__ == "__main__":
    main()
