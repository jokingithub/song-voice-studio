from __future__ import annotations

import json
import os
import shutil
import sys
from pathlib import Path
from typing import Any

from .paths import PROJECT_ROOT


def _load_dotenv_file(dotenv_path: Path) -> None:
    """Load simple KEY=VALUE lines from local .env without overriding real env vars."""
    try:
        if not dotenv_path.is_file():
            return
        for raw_line in dotenv_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value
    except OSError:
        pass


_load_dotenv_file(PROJECT_ROOT / ".env")
DESKTOP_PACKAGED = os.getenv("SONG_VOICE_DESKTOP_PACKAGED", "").strip().lower() in {"1", "true", "yes"}


def _path_from_env(name: str, default: Path) -> Path:
    value = os.getenv(name)
    return Path(value).expanduser().resolve() if value else default.resolve()


APP_RESOURCE_ROOT = _path_from_env("SONG_VOICE_RESOURCE_ROOT", PROJECT_ROOT)


def _default_user_data_root() -> Path:
    env_root = os.getenv("SONG_VOICE_DATA_ROOT")
    if env_root:
        return Path(env_root).expanduser().resolve()
    if DESKTOP_PACKAGED:
        base = os.getenv("LOCALAPPDATA") or os.getenv("XDG_DATA_HOME") or str(Path.home())
        # Keep disk folder ASCII so CUDA / ONNX / FFmpeg C++ loaders never hit Windows Unicode path issues
        return (Path(base) / "SongVoiceStudio").resolve()
    return PROJECT_ROOT.resolve()


USER_DATA_ROOT = _default_user_data_root()
USER_CONFIG_PATH = (
    (USER_DATA_ROOT / "user_config.json").resolve()
    if DESKTOP_PACKAGED or os.getenv("SONG_VOICE_DATA_ROOT")
    else (PROJECT_ROOT / "runtime" / "user_config.json").resolve()
)


def load_user_config() -> dict[str, Any]:
    if not USER_CONFIG_PATH.is_file():
        return {}
    try:
        data = json.loads(USER_CONFIG_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_user_config(patch: dict[str, Any]) -> dict[str, Any]:
    current = load_user_config()
    current.update({k: v for k, v in patch.items() if v is not None})
    USER_CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    USER_CONFIG_PATH.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding="utf-8")
    return current


_USER_CFG = load_user_config()


def _resolve_configurable_path(env_name: str, cfg_key: str, default: Path) -> Path:
    env_val = os.getenv(env_name)
    if env_val:
        return Path(env_val).expanduser().resolve()
    cfg_val = _USER_CFG.get(cfg_key)
    if isinstance(cfg_val, str) and cfg_val.strip():
        return Path(cfg_val.strip()).expanduser().resolve()
    return default.resolve()


RUNTIME_ROOT = _resolve_configurable_path(
    "SONG_VOICE_RUNTIME_ROOT",
    "runtime_root",
    USER_DATA_ROOT / "runtime",
)
MODEL_ROOT = _resolve_configurable_path(
    "SONG_VOICE_MODEL_ROOT",
    "model_root",
    (USER_DATA_ROOT / "models") if DESKTOP_PACKAGED else (PROJECT_ROOT / "models" / "downloads"),
)
LOG_DIR = _path_from_env(
    "SONG_VOICE_LOG_DIR",
    (USER_DATA_ROOT / "logs") if DESKTOP_PACKAGED else (RUNTIME_ROOT / "logs"),
)

UVR5_MODEL_DIR = _path_from_env("SONG_VOICE_UVR5_MODEL_DIR", MODEL_ROOT / "uvr5")
SEED_VC_MODEL_ROOT = _path_from_env("SONG_VOICE_SEED_VC_MODEL_ROOT", MODEL_ROOT / "seed-vc")
COSYVOICE_MODEL_ROOT = _path_from_env("SONG_VOICE_COSYVOICE_MODEL_ROOT", MODEL_ROOT / "cosyvoice")
RVC_MODEL_ROOT = _path_from_env("SONG_VOICE_RVC_MODEL_ROOT", MODEL_ROOT / "rvc")
RVC_BASE_MODEL_ROOT = _path_from_env("SONG_VOICE_RVC_BASE_MODEL_ROOT", RVC_MODEL_ROOT / "base_model")
DATABASE_PATH = _path_from_env("SONG_VOICE_DATABASE", RUNTIME_ROOT / "song_voice.sqlite3")


def _safe_is_file(path: Path) -> bool:
    try:
        return path.is_file()
    except OSError:
        return False


def _safe_is_dir(path: Path) -> bool:
    try:
        return path.is_dir()
    except OSError:
        return False


def find_ffmpeg_path() -> str | None:
    bundled_candidates = [
        APP_RESOURCE_ROOT / "ffmpeg" / "ffmpeg.exe",
        APP_RESOURCE_ROOT / "bin" / "ffmpeg.exe",
        PROJECT_ROOT / "packaging" / "ffmpeg" / "ffmpeg.exe",
    ]
    for candidate in bundled_candidates:
        if _safe_is_file(candidate):
            return str(candidate.resolve())
    found = shutil.which("ffmpeg")
    if found:
        return found
    local_app = os.getenv("LOCALAPPDATA")
    if local_app:
        winget_link = Path(local_app) / "Microsoft" / "WinGet" / "Links" / "ffmpeg.exe"
        if _safe_is_file(winget_link):
            return str(winget_link.resolve())
        winget_pkgs = Path(local_app) / "Microsoft" / "WinGet" / "Packages"
        if _safe_is_dir(winget_pkgs):
            try:
                for match in winget_pkgs.glob("*FFmpeg*/*/bin/ffmpeg.exe"):
                    if _safe_is_file(match):
                        return str(match.resolve())
            except OSError:
                pass
    return None


def ensure_bundled_tools_on_path() -> str | None:
    ffmpeg_path = find_ffmpeg_path()
    if ffmpeg_path:
        ff_dir = str(Path(ffmpeg_path).parent)
        cur_path = os.environ.get("PATH", "")
        if ff_dir.lower() not in cur_path.lower():
            os.environ["PATH"] = ff_dir + os.pathsep + cur_path
    return ffmpeg_path


BUNDLED_FFMPEG_PATH = ensure_bundled_tools_on_path()


_seed_vc_candidates = [
    APP_RESOURCE_ROOT / "vendor" / "seed-vc",
    PROJECT_ROOT / "vendor" / "seed-vc",
    PROJECT_ROOT / "backend" / "vendor" / "seed-vc",
]
SEED_VC_SOURCE = _path_from_env(
    "SONG_VOICE_SEED_VC_SOURCE",
    next((path for path in _seed_vc_candidates if _safe_is_file(path / "inference.py")), _seed_vc_candidates[0]),
)
_seed_vc_python_candidates = [
    APP_RESOURCE_ROOT / "runtime" / "py-core" / "python.exe",
    APP_RESOURCE_ROOT / "runtime" / "py-seedvc" / "python.exe",
    SEED_VC_SOURCE / ".venv" / "Scripts" / "python.exe",
    SEED_VC_SOURCE / ".venv" / "bin" / "python",
    Path(sys.executable),
]
SEED_VC_PYTHON = _path_from_env(
    "SONG_VOICE_SEED_VC_PYTHON",
    next((path for path in _seed_vc_python_candidates if _safe_is_file(path)), Path(sys.executable)),
)

_cosyvoice_candidates = [
    APP_RESOURCE_ROOT / "vendor" / "cosyvoice",
    PROJECT_ROOT / "backend" / "vendor" / "cosyvoice",
]
COSYVOICE_SOURCE = _path_from_env(
    "SONG_VOICE_COSYVOICE_SOURCE",
    next(
        (path for path in _cosyvoice_candidates if _safe_is_file(path / "cosyvoice" / "cli" / "cosyvoice.py")),
        _cosyvoice_candidates[0],
    ),
)
_cosyvoice_python_candidates = [
    APP_RESOURCE_ROOT / "runtime" / "py-tts" / "python.exe",
    COSYVOICE_SOURCE.parent / ".venv" / "Scripts" / "python.exe",
    COSYVOICE_SOURCE.parent / ".venv" / "bin" / "python",
    PROJECT_ROOT / ".venv" / "Scripts" / "python.exe",
    PROJECT_ROOT / ".venv" / "bin" / "python",
    Path(sys.executable),
]
COSYVOICE_PYTHON = _path_from_env(
    "SONG_VOICE_COSYVOICE_PYTHON",
    next((path for path in _cosyvoice_python_candidates if _safe_is_file(path)), Path(sys.executable)),
)

_rvc_python_candidates = [
    USER_DATA_ROOT / "runtime" / "py-rvc" / "Scripts" / "python.exe",
    USER_DATA_ROOT / "runtime" / "py-rvc" / "bin" / "python",
    APP_RESOURCE_ROOT / "runtime" / "py-rvc" / "python.exe",
    APP_RESOURCE_ROOT / "runtime" / "py-rvc" / "bin" / "python",
    PROJECT_ROOT / ".venv-rvc" / "Scripts" / "python.exe",
    PROJECT_ROOT / ".venv-rvc" / "bin" / "python",
    Path(sys.executable),
]
RVC_PYTHON = _path_from_env(
    "SONG_VOICE_RVC_PYTHON",
    next((path for path in _rvc_python_candidates if _safe_is_file(path)), Path(sys.executable)),
)


def get_disk_info(path: Path) -> dict[str, float | None]:
    target = path
    while not target.exists() and target != target.parent:
        target = target.parent
    try:
        usage = shutil.disk_usage(target)
        return {
            "free_gb": round(usage.free / (1024**3), 1),
            "total_gb": round(usage.total / (1024**3), 1),
        }
    except Exception:
        return {"free_gb": None, "total_gb": None}


DEFAULT_UVR5_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"
DEFAULT_COSYVOICE_MODEL = "cosyvoice3-fun-0.5b"
ALLOWED_AUDIO_SUFFIXES = {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".opus"}
