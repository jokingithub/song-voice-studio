from __future__ import annotations

import os
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _path_from_env(name: str, default: Path) -> Path:
    value = os.getenv(name)
    return Path(value).expanduser().resolve() if value else default.resolve()


RUNTIME_ROOT = _path_from_env("SONG_VOICE_RUNTIME_ROOT", PROJECT_ROOT / "runtime")
MODEL_ROOT = _path_from_env("SONG_VOICE_MODEL_ROOT", PROJECT_ROOT / "models" / "downloads")
UVR5_MODEL_DIR = _path_from_env("SONG_VOICE_UVR5_MODEL_DIR", MODEL_ROOT / "uvr5")
SEED_VC_MODEL_ROOT = _path_from_env("SONG_VOICE_SEED_VC_MODEL_ROOT", MODEL_ROOT / "seed-vc")
COSYVOICE_MODEL_ROOT = _path_from_env("SONG_VOICE_COSYVOICE_MODEL_ROOT", MODEL_ROOT / "cosyvoice")
DATABASE_PATH = _path_from_env("SONG_VOICE_DATABASE", RUNTIME_ROOT / "song_voice.sqlite3")

_seed_vc_candidates = [
    PROJECT_ROOT / "vendor" / "seed-vc",
    Path.home() / "Documents" / "Codex" / "2026-12-27" / "5070" / "work" / "seed-vc",
]
SEED_VC_SOURCE = _path_from_env(
    "SONG_VOICE_SEED_VC_SOURCE",
    next((path for path in _seed_vc_candidates if (path / "inference.py").is_file()), _seed_vc_candidates[0]),
)
_seed_vc_python_candidates = [
    SEED_VC_SOURCE / ".venv" / "Scripts" / "python.exe",
    SEED_VC_SOURCE / ".venv" / "bin" / "python",
    Path(sys.executable),
]
SEED_VC_PYTHON = _path_from_env(
    "SONG_VOICE_SEED_VC_PYTHON",
    next((path for path in _seed_vc_python_candidates if path.is_file()), Path(sys.executable)),
)

_cosyvoice_candidates = [
    PROJECT_ROOT / "backend" / "vendor" / "cosyvoice",
    PROJECT_ROOT.parent.parent / "Codex" / "2026-12-27" / "5070" / "work" / "CosyVoice" / "CosyVoice-main",
]
COSYVOICE_SOURCE = _path_from_env(
    "SONG_VOICE_COSYVOICE_SOURCE",
    next(
        (path for path in _cosyvoice_candidates if (path / "cosyvoice" / "cli" / "cosyvoice.py").is_file()),
        _cosyvoice_candidates[0],
    ),
)
_cosyvoice_python_candidates = [
    COSYVOICE_SOURCE.parent / ".venv" / "Scripts" / "python.exe",
    COSYVOICE_SOURCE.parent / ".venv" / "bin" / "python",
    PROJECT_ROOT.parent.parent / "Codex" / "2026-12-27" / "5070" / "work" / "CosyVoice" / ".venv" / "Scripts" / "python.exe",
    PROJECT_ROOT.parent.parent / "Codex" / "2026-12-27" / "5070" / "work" / "CosyVoice" / ".venv" / "bin" / "python",
    PROJECT_ROOT / ".venv" / "Scripts" / "python.exe",
    PROJECT_ROOT / ".venv" / "bin" / "python",
    Path(sys.executable),
]
COSYVOICE_PYTHON = _path_from_env(
    "SONG_VOICE_COSYVOICE_PYTHON",
    next((path for path in _cosyvoice_python_candidates if path.is_file()), Path(sys.executable)),
)

DEFAULT_UVR5_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"
DEFAULT_COSYVOICE_MODEL = "cosyvoice3-fun-0.5b"
ALLOWED_AUDIO_SUFFIXES = {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".opus"}
