"""Desktop sidecar launcher for Song Voice Studio (Tauri 2 / standalone Windows).

Starts FastAPI on an available localhost port, optionally serves the static
studio frontend on the same origin, writes rotating logs to LOG_DIR, prints a
single machine-readable READY_URL line for the desktop shell, and exits cleanly
if the parent desktop process terminates.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import signal
import socket
import sys
import threading
import time
from logging.handlers import RotatingFileHandler
from pathlib import Path


def _pick_free_port(host: str, preferred: int) -> int:
    if preferred > 0:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((host, preferred))
                return preferred
            except OSError:
                pass
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        return int(sock.getsockname()[1])


def _setup_logging(log_dir: Path) -> Path:
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / "backend.log"
    handler = RotatingFileHandler(log_file, maxBytes=5 * 1024 * 1024, backupCount=3, encoding="utf-8")
    formatter = logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    handler.setFormatter(formatter)

    root = logging.getLogger()
    root.setLevel(logging.INFO)
    root.addHandler(handler)
    return log_file


def _is_parent_alive(parent_pid: int) -> bool:
    if parent_pid <= 0:
        return True
    if sys.platform == "win32":
        import ctypes

        SYNCHRONIZE = 0x00100000
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, False, int(parent_pid))
        if not handle:
            return False
        try:
            exit_code = ctypes.c_ulong(0)
            if not kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
                return False
            return exit_code.value == STILL_ACTIVE
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(parent_pid, 0)
        return True
    except OSError:
        return False


def _start_parent_watchdog(parent_pid: int, shutdown_fn) -> None:
    if parent_pid <= 0:
        return

    def _watch() -> None:
        while True:
            time.sleep(1.5)
            if not _is_parent_alive(parent_pid):
                logging.getLogger("desktop_server").info("Parent process %s exited; shutting down sidecar.", parent_pid)
                shutdown_fn()
                time.sleep(3.0)
                os._exit(0)

    thread = threading.Thread(target=_watch, name="parent-watchdog", daemon=True)
    thread.start()


def main() -> None:
    parser = argparse.ArgumentParser(description="Song Voice Studio Desktop Backend Launcher")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0, help="Preferred port; 0 picks a free port")
    parser.add_argument("--static-dir", default="", help="Directory containing built frontend index.html")
    parser.add_argument("--resource-root", default="", help="Packaged resource root")
    parser.add_argument("--data-root", default="", help="User writable data root")
    parser.add_argument("--parent-pid", type=int, default=0, help="Parent desktop PID for watchdog")
    parser.add_argument("--port-file", default="", help="Optional JSON file to write bound port/URL")
    parser.add_argument("--packaged", action="store_true", help="Run with packaged desktop defaults")
    args = parser.parse_args()

    if args.packaged:
        os.environ["SONG_VOICE_DESKTOP_PACKAGED"] = "1"
    if args.resource_root:
        os.environ["SONG_VOICE_RESOURCE_ROOT"] = str(Path(args.resource_root).resolve())
    if args.data_root:
        os.environ["SONG_VOICE_DATA_ROOT"] = str(Path(args.data_root).resolve())
    if args.static_dir:
        os.environ["SONG_VOICE_STATIC_DIR"] = str(Path(args.static_dir).resolve())

    # Ensure backend/ is importable regardless of current working directory
    backend_dir = Path(__file__).resolve().parent
    if str(backend_dir) not in sys.path:
        sys.path.insert(0, str(backend_dir))

    from app.settings import LOG_DIR

    log_file = _setup_logging(LOG_DIR)
    logger = logging.getLogger("desktop_server")

    port = _pick_free_port(args.host, args.port)
    url = f"http://{args.host}:{port}"

    if args.port_file:
        pf = Path(args.port_file)
        pf.parent.mkdir(parents=True, exist_ok=True)
        pf.write_text(json.dumps({"host": args.host, "port": port, "url": url}, ensure_ascii=False), encoding="utf-8")

    logger.info("Starting Song Voice Studio sidecar at %s (log=%s)", url, log_file)

    import uvicorn
    from app.main import app

    config = uvicorn.Config(app, host=args.host, port=port, log_level="warning", access_log=False)
    server = uvicorn.Server(config)

    def _trigger_shutdown(*_args) -> None:
        server.should_exit = True

    signal.signal(signal.SIGTERM, _trigger_shutdown)
    signal.signal(signal.SIGINT, _trigger_shutdown)
    _start_parent_watchdog(args.parent_pid, _trigger_shutdown)

    # Emit machine-readable ready banner once socket starts listening
    orig_startup = server.startup

    async def _startup_with_banner(sockets=None):
        await orig_startup(sockets=sockets)
        print(f"READY_URL={url}", flush=True)
        logger.info("Sidecar ready at %s", url)

    server.startup = _startup_with_banner
    server.run()


if __name__ == "__main__":
    main()
