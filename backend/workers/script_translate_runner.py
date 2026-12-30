"""Local bilingual subtitle translation and copy editing using an instruct model."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer


@torch.inference_mode()
def translate(request: dict) -> list[str]:
    device = os.getenv("SONG_VOICE_SCRIPT_DEVICE") or ("cuda" if torch.cuda.is_available() else "cpu")
    tokenizer = AutoTokenizer.from_pretrained(request["model"], local_files_only=True)
    model = AutoModelForCausalLM.from_pretrained(
        request["model"], local_files_only=True, use_safetensors=True,
        torch_dtype=torch.float16 if device.startswith("cuda") else torch.float32,
    ).eval().to(device)
    target = "Simplified Chinese" if request["target"] == "zh" else "English"
    instruction = f"Translate the following subtitle into {target}."
    if request["polish"]:
        instruction += f" Polish the wording for natural spoken {target}, correcting grammar and punctuation."
    instruction += " Preserve the meaning and names. Output only the finished subtitle."
    translations = []
    for text in request["texts"]:
        prompt = tokenizer.apply_chat_template(
            [{"role": "system", "content": instruction}, {"role": "user", "content": text}],
            tokenize=False, add_generation_prompt=True,
        )
        inputs = tokenizer(prompt, return_tensors="pt", add_special_tokens=False).to(device)
        prefix = inputs.input_ids.shape[1]
        output = model.generate(**inputs, do_sample=False, max_new_tokens=min(8192, prefix * 3 + 64))
        translation = tokenizer.decode(output[0, prefix:], skip_special_tokens=True).strip()
        if not translation:
            raise ValueError("本地翻译结果为空，请检查台词或模型")
        translations.append(translation)
    return translations


if __name__ == "__main__":
    request_path = Path(sys.argv[1])
    translations = translate(json.loads(request_path.read_text(encoding="utf-8")))
    request_path.with_name("result.json").write_text(
        json.dumps({"translations": translations}, ensure_ascii=False), encoding="utf-8",
    )
