"""Locations relative to the installed backend, shared by dev and desktop builds."""

from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[2]
PROJECT_ROOT = BACKEND_ROOT.parent
WORKERS_ROOT = BACKEND_ROOT / "workers"
