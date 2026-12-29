"""RVC v2 training inputs. Imported only inside the isolated RVC interpreter."""
from __future__ import annotations

import hashlib
import math
import os
import shutil
from pathlib import Path
from types import SimpleNamespace

import faiss
import numpy as np
import requests
import soundfile as sf
import torch
from scipy.signal import butter, resample_poly, sosfilt

if __package__:
    from .rvc_runner import _configure_checkpoint_loading, _prepare_base_assets
else:
    from rvc_runner import _configure_checkpoint_loading, _prepare_base_assets


RATE = 40_000
HOP = 400
SEGMENT = 32
FEATURES = 768
REVISION = "e6d0c1a17da07c33557852f9dfa2bd44cc75737d"
PRETRAINED = {
    "f0G40k.pth": "3b2c44035e782c4b14ddc0bede9e2f4a724d025cd073f736d4f43708453adfcb",
    "f0D40k.pth": "6b6ab091e70801b28e3f41f335f2fc5f3f35c75b39ae2628d419644ec2b0fa09",
}


def pretrained(directory: Path, filename: str, work: Path) -> Path:
    """Pin and verify both initial networks. A local copy supports offline training."""
    expected = PRETRAINED[filename]
    target = directory / filename
    if target.is_file():
        with target.open("rb") as stream:
            digest = hashlib.sha256()
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        if digest.hexdigest() != expected:
            raise ValueError(f"RVC 训练底模校验失败，请检查 {target}")
        return target
    if os.getenv("HF_HUB_OFFLINE", "").lower() in {"1", "true", "yes"}:
        raise FileNotFoundError(f"离线训练缺少底模，请把 {filename} 放入 {directory}")
    url = f"https://huggingface.co/lj1995/VoiceConversionWebUI/resolve/{REVISION}/pretrained_v2/{filename}"
    part = work / f"{filename}.part"
    digest = hashlib.sha256()
    try:
        with requests.get(url, stream=True, timeout=(15, 90)) as response, part.open("wb") as output:
            response.raise_for_status()
            for chunk in response.iter_content(1024 * 1024):
                digest.update(chunk)
                output.write(chunk)
    except requests.RequestException as exc:
        raise RuntimeError(f"获取训练底模失败，可将 {url} 下载到 {target}") from exc
    if digest.hexdigest() != expected:
        raise ValueError(f"下载的训练底模 {filename} 不是预期版本")
    directory.mkdir(parents=True, exist_ok=True)
    # The cache can be on another drive. Keep incomplete writes outside the catalog.
    staged = directory / f".{work.name}-{filename}.part"
    try:
        shutil.copyfile(part, staged)
        staged.replace(target)
    finally:
        staged.unlink(missing_ok=True)
        part.unlink(missing_ok=True)
    return target


def _audio(path: Path) -> np.ndarray:
    samples, rate = sf.read(path, dtype="float32", always_2d=True)
    samples = samples.mean(axis=1)
    divisor = math.gcd(rate, RATE)
    samples = resample_poly(samples, RATE // divisor, rate // divisor)
    samples = sosfilt(butter(5, 48, fs=RATE, btype="highpass", output="sos"), samples).astype(np.float32)
    peak = np.max(np.abs(samples))
    if not np.isfinite(peak) or peak < 1e-5:
        raise ValueError(f"训练片段 {path.name} 静音或损坏，请重新选择")
    samples *= 0.95 / peak
    # HuBERT's receptive field consumes a few frames. Preserve a full generator segment.
    return np.pad(samples, (0, max(0, (SEGMENT + 4) * HOP - len(samples))))


@torch.inference_mode()
def extract(clips: list[str], base: Path, work: Path, index_path: Path, device: torch.device, report) -> list[Path]:
    import rvc_python
    from rvc_python.lib.rmvpe import RMVPE
    from rvc_python.modules.vc.utils import load_hubert

    package = Path(rvc_python.__file__).resolve().parent
    _prepare_base_assets(package, base)
    _configure_checkpoint_loading(package)
    hubert = load_hubert(SimpleNamespace(device=device, is_half=False), package)
    rmvpe = RMVPE(str(package / "base_model" / "rmvpe.pt"), is_half=False, device=str(device))
    index = faiss.IndexFlatL2(FEATURES)
    examples = []
    for number, clip in enumerate(clips, start=1):
        audio = _audio(Path(clip))
        audio16 = resample_poly(audio, 2, 5).astype(np.float32)
        speech = torch.from_numpy(audio16).unsqueeze(0).to(device)
        phones = hubert.extract_features(source=speech, padding_mask=None, output_layer=12)[0][0]
        phones = phones.float().cpu().numpy()
        pitch = rmvpe.infer_from_audio(audio16, thred=0.03).astype(np.float32)
        if not np.isfinite(phones).all() or not np.isfinite(pitch).all():
            raise ValueError("F0 或 HuBERT 特征出现异常，请检查录音质量")
        frames = min(len(phones) * 2, len(pitch), len(audio) // HOP)
        if frames < SEGMENT:
            raise ValueError("训练片段过短，无法提取有效特征")
        index.add(np.ascontiguousarray(phones))
        # HuBERT has one vector per 20 ms while the RVC generator uses 10 ms.
        phones = np.repeat(phones, 2, axis=0)
        for start in range(0, frames, 256):
            end = min(start + 256, frames)
            start = min(start, end - SEGMENT)
            path = work / f"features-{len(examples)}.npz"
            np.savez(path, audio=audio[start * HOP:end * HOP], phones=phones[start:end], pitch=pitch[start:end])
            examples.append(path)
        report(number, len(clips))
    temporary = index_path.with_suffix(".partial")
    with temporary.open("wb") as stream:
        faiss.write_index(index, faiss.PyCallbackIOWriter(stream.write))
    temporary.replace(index_path)
    return examples


def collate(paths: list[Path], device: torch.device):
    audio, phones, pitch = [], [], []
    for path in paths:
        with np.load(path, allow_pickle=False) as example:
            audio.append(torch.from_numpy(example["audio"]))
            phones.append(torch.from_numpy(example["phones"]))
            pitch.append(torch.from_numpy(example["pitch"]))
    lengths = torch.tensor([len(item) for item in pitch], dtype=torch.long, device=device)
    wave, features, hz = [
        torch.nn.utils.rnn.pad_sequence(field, batch_first=True).to(device) for field in (audio, phones, pitch)
    ]
    minimum, maximum = math.log1p(50 / 700), math.log1p(1100 / 700)
    coarse = ((torch.log1p(hz / 700) - minimum) * 254 / (maximum - minimum) + 1).round().clamp(1, 255).long()
    return wave, features, coarse, hz, lengths
