from __future__ import annotations

import argparse
import json
import os
import sys
import traceback
from pathlib import Path


def _load_request(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _append_import_paths(source_dir: Path) -> None:
    source = str(source_dir.resolve())
    matcha = str((source_dir / "third_party" / "Matcha-TTS").resolve())
    if source not in sys.path:
        sys.path.insert(0, source)
    if matcha not in sys.path:
        sys.path.insert(0, matcha)


def _instruction_text(value: str) -> str:
    value = value.strip()
    if not value:
        raise ValueError("instruction is required for instruct mode")
    if "<|endofprompt|>" in value:
        return value
    return f"You are a helpful assistant. {value}<|endofprompt|>"


def _prompt_text(value: str) -> str:
    value = value.strip()
    if not value:
        raise ValueError("prompt_text is required for zero_shot mode")
    return value if "<|endofprompt|>" in value else f"You are a helpful assistant.<|endofprompt|>{value}"


def _cross_lingual_text(value: str) -> str:
    return value if "<|endofprompt|>" in value else f"You are a helpful assistant.<|endofprompt|>{value}"


def run(request: dict) -> None:
    source_dir = Path(request["source_dir"]).resolve()
    os.environ.setdefault("COSYVOICE_DISABLE_REMOTE_FRONTEND", "1")
    _append_import_paths(source_dir)

    # Import torch before optional audio dependencies. This avoids the Windows
    # CUDA DLL initialization order issue seen in the upstream WebUI.
    import torch

    from cosyvoice.cli.cosyvoice import AutoModel
    from cosyvoice.utils.common import set_all_random_seed
    import soundfile as sf

    seed = request.get("seed")
    if seed is not None:
        set_all_random_seed(int(seed))

    model = AutoModel(
        model_dir=str(Path(request["model_dir"]).resolve()),
        fp16=bool(request.get("fp16", True)) and torch.cuda.is_available(),
    )
    text = str(request["text"])
    mode = request["mode"]
    prompt_audio = request.get("prompt_audio")
    prompt_text = request.get("prompt_text") or ""
    instruction = request.get("instruction") or ""
    speed = float(request.get("speed", 1.0))
    text_frontend = bool(request.get("text_frontend", False))

    if mode == "zero_shot":
        if not prompt_audio or not prompt_text.strip():
            raise ValueError("zero_shot mode requires prompt_audio and prompt_text")
        results = model.inference_zero_shot(
            text,
            _prompt_text(prompt_text),
            str(Path(prompt_audio).resolve()),
            stream=False,
            speed=speed,
            text_frontend=text_frontend,
        )
    elif mode == "cross_lingual":
        if not prompt_audio:
            raise ValueError("cross_lingual mode requires prompt_audio")
        results = model.inference_cross_lingual(
            _cross_lingual_text(text),
            str(Path(prompt_audio).resolve()),
            stream=False,
            speed=speed,
            text_frontend=text_frontend,
        )
    elif mode == "instruct":
        if not prompt_audio:
            raise ValueError("instruct mode requires prompt_audio")
        results = model.inference_instruct2(
            text,
            _instruction_text(instruction),
            str(Path(prompt_audio).resolve()),
            stream=False,
            speed=speed,
            text_frontend=text_frontend,
        )
    else:
        raise ValueError(f"Unsupported TTS mode: {mode}")

    chunks = []
    for result in results:
        speech = result.get("tts_speech")
        if speech is not None and speech.numel() > 0:
            chunks.append(speech.detach().cpu())
    if not chunks:
        raise RuntimeError("CosyVoice returned no audio")

    waveform = torch.cat(chunks, dim=1)
    output_path = Path(request["output"]).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(output_path), waveform.squeeze(0).numpy(), model.sample_rate, subtype="PCM_16")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--request", type=Path, required=True)
    args = parser.parse_args()
    try:
        run(_load_request(args.request))
    except Exception:
        traceback.print_exc()
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
