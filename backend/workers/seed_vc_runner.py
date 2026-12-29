from __future__ import annotations

import argparse
import importlib.util
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import soundfile as sf

if __package__:
    from .realtime_seed_vc_worker import _patch_local_model_loader, _prepare_local_config
else:
    from realtime_seed_vc_worker import _patch_local_model_loader, _prepare_local_config


def _parse_bool(value: str) -> bool:
    return value.strip().lower() in {"1", "true", "yes", "y", "on"}


def _save_audio(path: str, waveform, sample_rate: int) -> None:
    data = waveform.detach().cpu().numpy()
    if data.ndim == 2 and data.shape[0] <= 8:
        data = data[0] if data.shape[0] == 1 else data.T
    sf.write(path, data, sample_rate, subtype="PCM_16")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed-vc-source", required=True)
    parser.add_argument("--model-root", required=True)
    parser.add_argument("--source", required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--checkpoint", required=True)
    parser.add_argument("--config", required=True)
    parser.add_argument("--diffusion-steps", type=int, default=30)
    parser.add_argument("--length-adjust", type=float, default=1.0)
    parser.add_argument("--inference-cfg-rate", type=float, default=0.7)
    parser.add_argument("--f0-condition", default="false")
    parser.add_argument("--auto-f0-adjust", default="false")
    parser.add_argument("--semi-tone-shift", type=int, default=0)
    parser.add_argument("--fp16", default="true")
    args = parser.parse_args()

    seed_vc_source = Path(args.seed_vc_source).resolve()
    model_root = Path(args.model_root).resolve()
    if not (seed_vc_source / "inference.py").is_file():
        raise FileNotFoundError(f"Seed-VC source not found: {seed_vc_source}")

    os.chdir(model_root)
    sys.path.insert(0, str(seed_vc_source))
    module_spec = importlib.util.spec_from_file_location("song_voice_seed_vc_inference", seed_vc_source / "inference.py")
    if module_spec is None or module_spec.loader is None:
        raise RuntimeError("Could not load Seed-VC inference module")
    module = importlib.util.module_from_spec(module_spec)
    module_spec.loader.exec_module(module)
    module.torchaudio.save = _save_audio
    _patch_local_model_loader(module, model_root, seed_vc_source)
    local_config = _prepare_local_config(Path(args.config).resolve(), model_root)

    output_dir = Path(args.output).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    inference_args = SimpleNamespace(
        source=str(Path(args.source).resolve()),
        target=str(Path(args.target).resolve()),
        output=str(output_dir),
        diffusion_steps=args.diffusion_steps,
        length_adjust=args.length_adjust,
        inference_cfg_rate=args.inference_cfg_rate,
        f0_condition=_parse_bool(args.f0_condition),
        auto_f0_adjust=_parse_bool(args.auto_f0_adjust),
        semi_tone_shift=args.semi_tone_shift,
        checkpoint=str(Path(args.checkpoint).resolve()),
        config=str(local_config),
        fp16=_parse_bool(args.fp16),
    )
    module.main(inference_args)


if __name__ == "__main__":
    main()
