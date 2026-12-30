"""One isolated HTDemucs inference, operating on 44.1 kHz stereo float WAV."""
from __future__ import annotations

import json
import sys
from fractions import Fraction
from pathlib import Path


def split(weights: Path, source: Path) -> None:
    import soundfile as sf
    import torch
    from demucs.apply import apply_model
    from demucs.htdemucs import HTDemucs
    from safetensors import safe_open
    from safetensors.torch import load_file

    torch.set_num_threads(min(torch.get_num_threads(), 6))
    with safe_open(weights, framework="pt") as checkpoint:
        config = json.loads(checkpoint.metadata()["kwargs"])
    segment = config["segment"]
    config["segment"] = Fraction(segment["numerator"], segment["denominator"])
    model = HTDemucs(**config)
    model.load_state_dict(load_file(weights))
    model.eval()
    audio, rate = sf.read(source, dtype="float32", always_2d=True)
    track = torch.from_numpy(audio.T.copy())
    mono = track.mean(0)
    center, scale = mono.mean(), mono.std(unbiased=False).clamp_min(1e-6)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    with torch.inference_mode():
        result = apply_model(model, ((track - center) / scale)[None], device=device, shifts=0, overlap=0.25)
        stems = result[0].cpu() * scale + center
        if not torch.isfinite(stems).all() or stems.shape[1:] != track.shape:
            raise ValueError("分轨结果长度或采样异常")
        for name, stem in zip(model.sources, stems):
            sf.write(source.with_name(f"{name}.wav"), stem.T.numpy(), rate, subtype="FLOAT")


if __name__ == "__main__":
    if len(sys.argv) > 3 and Path(sys.argv[3]).is_dir():
        sys.path.append(sys.argv[3])
    split(Path(sys.argv[1]), Path(sys.argv[2]))
