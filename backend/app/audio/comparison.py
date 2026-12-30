from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf

from .mixer import MIX_BALANCE_TARGETS, AudioMixer


def match_preview_levels(paths: list[Path], output_dir: Path, prefix: str) -> list[Path]:
    """Match one group of takes, retaining 1 dB of headroom on the highest crest factor."""
    target = MIX_BALANCE_TARGETS["standard"][0]
    levels = []
    for path in paths:
        samples, _ = sf.read(path, dtype="float32")
        rms = AudioMixer._rms(samples)
        if not samples.size or not np.isfinite(rms):
            raise ValueError("试听音频为空或包含无效采样")
        levels.append(rms)
        if rms > 1e-5:
            peak = float(np.max(np.abs(samples)))
            target = min(target, 0.8912509 * rms / peak)

    # Read one file at a time, even for eight long stereo takes. Never boost silence.
    outputs = []
    for index, (path, rms) in enumerate(zip(paths, levels), start=1):
        samples, rate = sf.read(path, dtype="float32")
        if rms > 1e-5:
            samples *= target / rms
        output = output_dir / f"{prefix}_{index}.wav"
        sf.write(output, samples, rate, subtype="PCM_16")
        outputs.append(output)
    return outputs
