"""Offline Whisper transcription with optional speaker clustering."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from whisper.model import ModelDimensions, Whisper


def _native_key(key: str) -> str:
    # Use the bundled multilingual tokenizer even when a shared HF cache contains
    # only the encoder/decoder tensors and configuration (e.g. a voice model cache).
    key = key.removeprefix("model.")
    for source, target in (
        ("embed_positions.weight", "positional_embedding"), ("embed_tokens", "token_embedding"),
        ("encoder.layer_norm", "encoder.ln_post"), ("decoder.layer_norm", "decoder.ln"),
        (".layers.", ".blocks."), ("self_attn_layer_norm", "attn_ln"),
        ("encoder_attn_layer_norm", "cross_attn_ln"), ("final_layer_norm", "mlp_ln"),
        ("self_attn", "attn"), ("encoder_attn", "cross_attn"), ("q_proj", "query"),
        ("k_proj", "key"), ("v_proj", "value"), ("out_proj", "out"), ("fc1", "mlp.0"), ("fc2", "mlp.2"),
    ):
        key = key.replace(source, target)
    return key


def load_model(path: Path, device: str) -> Whisper:
    if path.suffix == ".pt":
        checkpoint = torch.load(path, map_location="cpu", weights_only=True)
        dimensions = ModelDimensions(**checkpoint["dims"])
        weights = checkpoint["model_state_dict"]
    else:
        from safetensors.torch import load_file

        if path.is_dir():
            path = path / "model.safetensors"
        config = json.loads(path.with_name("config.json").read_text(encoding="utf-8"))
        dimensions = ModelDimensions(
            n_mels=config["num_mel_bins"], n_audio_ctx=config["max_source_positions"],
            n_audio_state=config["d_model"], n_audio_head=config["encoder_attention_heads"],
            n_audio_layer=config["encoder_layers"], n_vocab=config["vocab_size"],
            n_text_ctx=config["max_target_positions"], n_text_state=config["d_model"],
            n_text_head=config["decoder_attention_heads"], n_text_layer=config["decoder_layers"],
        )
        weights = {_native_key(key): value for key, value in load_file(str(path)).items() if key.startswith("model.")}
    model = Whisper(dimensions)
    model.load_state_dict(weights)
    return model.eval().to(device)


def speech_ranges(samples: np.ndarray, multiple: bool):
    """Split on pauses so Whisper doesn't merge alternating speakers into one sentence."""
    block = 320  # 20 ms at 16 kHz
    frames = samples[:len(samples) // block * block].reshape(-1, block)
    volume = np.sqrt(np.mean(frames ** 2, axis=1))
    if not len(volume) or volume.max() < 0.0001:
        return
    if not multiple:
        yield 0, len(samples)
        return
    threshold = max(volume.max() * 0.02, min(np.quantile(volume, 0.1) * 3, volume.max() * 0.1))
    active = np.flatnonzero(volume > threshold)
    for section in np.split(active, np.flatnonzero(np.diff(active) > 25) + 1):
        if len(section) >= 5:
            yield max(0, (section[0] - 8) * block), min(len(samples), (section[-1] + 9) * block)


def label_speakers(samples: np.ndarray, lines: list[dict], speakers: int, model: str) -> None:
    import onnxruntime as ort
    from scipy.cluster.vq import kmeans2
    from torchaudio.compliance.kaldi import fbank

    session = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
    embeddings = []
    for line in lines:
        clip = samples[line["start_ms"] * 16:line["end_ms"] * 16]
        if len(clip) < 8000:
            clip = np.pad(clip, (0, 8000 - len(clip)))
        features = fbank(torch.from_numpy(clip)[None], num_mel_bins=80, dither=0, sample_frequency=16000)
        features -= features.mean(dim=0, keepdim=True)
        embedding = session.run(None, {session.get_inputs()[0].name: features[None].numpy()})[0].ravel()
        embeddings.append(embedding / max(np.linalg.norm(embedding), 1e-8))
    _, labels = kmeans2(np.asarray(embeddings), min(speakers, len(lines)), minit="++", seed=42)
    names = {}
    for line, label in zip(lines, labels):
        line["speaker"] = names.setdefault(label, f"说话人 {len(names) + 1}")


@torch.inference_mode()
def transcribe(request: dict) -> dict:
    device = os.getenv("SONG_VOICE_SCRIPT_DEVICE") or ("cuda" if torch.cuda.is_available() else "cpu")
    model = load_model(Path(request["model"]), device)
    samples, rate = sf.read(request["audio"], dtype="float32")
    if rate != 16_000 or samples.ndim != 1:
        raise ValueError("语音识别输入应为 16 kHz 单声道")
    language = request["language"]
    speakers = request["speakers"]
    lines = []
    for start, end in speech_ranges(samples, speakers > 1):
        result = model.transcribe(
            samples[start:end], language=None if language == "auto" else language,
            temperature=0, fp16=device.startswith("cuda"), condition_on_previous_text=False, verbose=None,
        )
        if language == "auto" and result["text"].strip():
            language = result["language"]
        for item in result["segments"]:
            begin_ms = round(int(start) / 16 + item["start"] * 1000)
            end_ms = min(round(int(end) / 16), round(int(start) / 16 + item["end"] * 1000))
            text = item["text"].strip()
            if text and end_ms > begin_ms:
                lines.append({"start_ms": begin_ms, "end_ms": end_ms, "text": text, "speaker": "说话人 1"})
    if speakers > 1 and len(lines) > 1:
        label_speakers(samples, lines, speakers, request["embedding"])
    return {"language": language, "segments": lines}


if __name__ == "__main__":
    request_path = Path(sys.argv[1])
    result = transcribe(json.loads(request_path.read_text(encoding="utf-8")))
    request_path.with_name("result.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
