from __future__ import annotations

import os
import signal
import subprocess
from typing import Any


def terminate_process_tree(process: subprocess.Popen[Any]) -> None:
    """Stop a job's worker and its children before reclaiming files and the GPU."""
    if process.poll() is not None:
        return
    try:
        if os.name == "nt":
            # A Windows venv's python.exe can be a launcher. taskkill may return
            # while the actual interpreter is still releasing large file handles.
            try:
                import psutil
            except ImportError:
                psutil = None
            children = []
            if psutil:
                try:
                    children = psutil.Process(process.pid).children(recursive=True)
                except psutil.Error:
                    pass
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(process.pid)],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW, timeout=3, check=True,
            )
            if children:
                psutil.wait_procs(children, timeout=5)
        elif os.getpgid(process.pid) == process.pid:
            os.killpg(process.pid, signal.SIGKILL)
        else:
            process.terminate()
        process.wait(timeout=2)
    except (OSError, subprocess.SubprocessError):
        if process.poll() is None:
            process.kill()
            process.wait()


def is_process_alive(parent_pid: int) -> bool:
    if parent_pid <= 0:
        return True
    if os.name == "nt":
        import ctypes

        SYNCHRONIZE = 0x00100000
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        kernel32 = ctypes.windll.kernel32
        kernel32.OpenProcess.restype = ctypes.c_void_p
        handle = kernel32.OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, False, int(parent_pid))
        if not handle:
            return False
        try:
            exit_code = ctypes.c_ulong(0)
            if not kernel32.GetExitCodeProcess(ctypes.c_void_p(handle), ctypes.byref(exit_code)):
                return False
            return exit_code.value == STILL_ACTIVE
        finally:
            kernel32.CloseHandle(ctypes.c_void_p(handle))
    try:
        os.kill(parent_pid, 0)
        return True
    except PermissionError:
        return True
    except OSError:
        return False
