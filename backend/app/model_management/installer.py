from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import uuid
import zipfile
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from ..core.paths import PROJECT_ROOT
from ..core.settings import DESKTOP_PACKAGED, USER_DATA_ROOT


PYPI_MIRRORS: tuple[tuple[str, list[str]], ...] = (
    (
        "清华 TUNA 镜像",
        ["-i", "https://pypi.tuna.tsinghua.edu.cn/simple", "--trusted-host", "pypi.tuna.tsinghua.edu.cn"],
    ),
    (
        "阿里云镜像",
        ["-i", "https://mirrors.aliyun.com/pypi/simple", "--trusted-host", "mirrors.aliyun.com"],
    ),
    (
        "PyPI 官方源",
        [],
    ),
)

# IMPORTANT: Never mix CPU PyPI (--extra-index-url) when installing torch/torchaudio,
# otherwise pip picks a newer CPU-only torch version from PyPI instead of +cu128!
TORCH_CU128_MIRRORS: tuple[tuple[str, list[str]], ...] = (
    (
        "南京大学镜像 (NJU cu128)",
        [
            "--index-url",
            "https://mirrors.nju.edu.cn/pytorch/whl/cu128",
            "--trusted-host",
            "mirrors.nju.edu.cn",
        ],
    ),
    (
        "阿里云镜像 (Aliyun cu128)",
        [
            "--no-index",
            "-f",
            "https://mirrors.aliyun.com/pytorch-wheels/cu128/",
            "--trusted-host",
            "mirrors.aliyun.com",
        ],
    ),
    (
        "上海交大镜像 (SJTU cu128)",
        [
            "--no-index",
            "-f",
            "https://mirror.sjtu.edu.cn/pytorch-wheels/cu128/",
            "--trusted-host",
            "mirror.sjtu.edu.cn",
        ],
    ),
    (
        "PyTorch 官方源 (cu128)",
        [
            "--index-url",
            "https://download.pytorch.org/whl/cu128",
        ],
    ),
)


def default_rvc_venv_dir() -> Path:
    if DESKTOP_PACKAGED:
        return (USER_DATA_ROOT / "runtime" / "py-rvc").resolve()
    return (PROJECT_ROOT / ".venv-rvc").resolve()


def venv_python_path(venv_dir: Path) -> Path:
    if os.name == "nt":
        return (venv_dir / "Scripts" / "python.exe").resolve()
    return (venv_dir / "bin" / "python").resolve()


def _detect_nvidia_gpu() -> bool:
    if not shutil.which("nvidia-smi"):
        return False
    try:
        proc = subprocess.run(
            ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
        return proc.returncode == 0 and bool(proc.stdout.strip())
    except Exception:
        return False


def _patch_setup_py_pure_python(setup_py: Path) -> None:
    """Strip C++/CUDA extension compilation from fairseq setup.py (RVC only uses pure-Python HuBERT loader)."""
    text = setup_py.read_text(encoding="utf-8", errors="replace")
    lines = text.splitlines(keepends=True)
    insert_idx = 0
    for i, line in enumerate(lines):
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or stripped.startswith("from __future__"):
            insert_idx = i + 1
            continue
        break
    shim = (
        "\n# Patched by Song Voice Studio: skip unused C++/Cython translation extensions\n"
        "import setuptools as _svs_st\n"
        "_svs_orig_setup = _svs_st.setup\n"
        "def _svs_pure_setup(*_a, **_kw):\n"
        "    _kw['ext_modules'] = []\n"
        "    _kw.pop('cmdclass', None)\n"
        "    return _svs_orig_setup(*_a, **_kw)\n"
        "_svs_st.setup = _svs_pure_setup\n\n"
    )
    lines.insert(insert_idx, shim)
    setup_py.write_text("".join(lines), encoding="utf-8")


def _terminate_process_tree(proc: subprocess.Popen[Any]) -> None:
    try:
        if proc.poll() is not None:
            return
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=3,
                check=False,
            )
        else:
            proc.terminate()
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class RvcRuntimeInstaller:
    """Install and verify an isolated Python venv for rvc-python with live progress & cancel."""

    def __init__(
        self,
        *,
        on_installed: Callable[[Path], None] | None = None,
        get_current_python: Callable[[], Path] | None = None,
        is_runtime_ready: Callable[[], bool] | None = None,
        get_runtime_error: Callable[[], str | None] | None = None,
    ) -> None:
        self._on_installed = on_installed
        self._get_current_python = get_current_python
        self._is_runtime_ready = is_runtime_ready
        self._get_runtime_error = get_runtime_error
        self._lock = threading.RLock()
        self._proc: subprocess.Popen[str] | None = None
        self._cancelled = False
        self._logs: deque[str] = deque(maxlen=80)
        self._state: dict[str, Any] = {
            "job_id": None,
            "status": "not_installed",
            "progress": 0.0,
            "stage": "",
            "message": "",
            "error": None,
            "cuda_available": None,
            "torch_version": None,
            "started_at": None,
            "finished_at": None,
        }

    def target_venv_dir(self) -> Path:
        return default_rvc_venv_dir()

    def get_status(self) -> dict[str, Any]:
        installed = bool(self._is_runtime_ready()) if self._is_runtime_ready else False
        current_py = str(self._get_current_python()) if self._get_current_python else ""
        runtime_err = self._get_runtime_error() if self._get_runtime_error else None
        with self._lock:
            state = dict(self._state)
            logs = list(self._logs)

        if state["status"] == "installing":
            effective_status = "installing"
        elif installed:
            effective_status = "ready"
        elif state["status"] == "error":
            effective_status = "error"
        else:
            effective_status = "not_installed"

        return {
            "installed": installed,
            "status": effective_status,
            "job_id": state["job_id"],
            "progress": 100.0 if effective_status == "ready" else state["progress"],
            "stage": state["stage"],
            "message": state["message"]
            or ("RVC 独立运行环境已就绪" if effective_status == "ready" else "尚未安装独立 RVC Python 环境（rvc-python）"),
            "error": None if effective_status == "ready" else (state["error"] or (runtime_err if effective_status == "error" else None)),
            "python_executable": current_py,
            "target_venv_dir": str(self.target_venv_dir()),
            "cuda_available": state["cuda_available"],
            "torch_version": state["torch_version"],
            "logs": logs[-12:],
            "started_at": state["started_at"],
            "finished_at": state["finished_at"],
        }

    def start(self) -> dict[str, Any]:
        if self._is_runtime_ready and self._is_runtime_ready():
            return self.get_status()
        already_installing = False
        job_id = ""
        with self._lock:
            if self._state["status"] == "installing":
                already_installing = True
            else:
                job_id = uuid.uuid4().hex
                self._cancelled = False
                self._logs.clear()
                self._state.update(
                    {
                        "job_id": job_id,
                        "status": "installing",
                        "progress": 2.0,
                        "stage": "init",
                        "message": "正在准备创建 RVC 独立 Python 环境...",
                        "error": None,
                        "started_at": _now(),
                        "finished_at": None,
                    }
                )
        if already_installing:
            return self.get_status()
        thread = threading.Thread(target=self._run, args=(job_id,), daemon=True)
        thread.start()
        return self.get_status()

    def cancel(self) -> dict[str, Any]:
        proc: subprocess.Popen[str] | None = None
        was_installing = False
        with self._lock:
            if self._state["status"] == "installing":
                was_installing = True
                self._cancelled = True
                proc = self._proc
                self._state.update(
                    {
                        "status": "not_installed",
                        "progress": 0.0,
                        "stage": "cancelled",
                        "message": "已取消 RVC 环境安装",
                        "error": None,
                        "finished_at": _now(),
                    }
                )
                self._logs.append("已收到取消请求，正在终止安装进程...")
        if was_installing and proc is not None:
            _terminate_process_tree(proc)
        return self.get_status()

    def _is_cancelled(self) -> bool:
        with self._lock:
            return self._cancelled

    def _update(
        self,
        *,
        progress: float | None = None,
        stage: str | None = None,
        message: str | None = None,
        log: str | None = None,
    ) -> None:
        with self._lock:
            if self._cancelled:
                return
            if progress is not None:
                self._state["progress"] = round(float(progress), 1)
            if stage is not None:
                self._state["stage"] = stage
            if message is not None:
                self._state["message"] = message
            if log:
                self._logs.append(log)

    def _run_cmd(self, cmd: list[str], *, cwd: Path | None = None, progress_hint: float | None = None) -> tuple[int, str]:
        if self._is_cancelled():
            raise InterruptedError("安装已取消")
        env = dict(os.environ)
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        env["PIP_DISABLE_PIP_VERSION_CHECK"] = "1"
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        proc = subprocess.Popen(
            cmd,
            cwd=str(cwd) if cwd else None,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=creationflags,
        )
        with self._lock:
            if self._cancelled:
                _terminate_process_tree(proc)
                raise InterruptedError("安装已取消")
            self._proc = proc

        tail_lines: deque[str] = deque(maxlen=40)
        try:
            if proc.stdout is not None:
                for raw in proc.stdout:
                    if self._is_cancelled():
                        _terminate_process_tree(proc)
                        raise InterruptedError("安装已取消")
                    line = raw.strip()
                    if not line:
                        continue
                    tail_lines.append(line)
                    with self._lock:
                        self._logs.append(line[:220])
                        if progress_hint is not None and self._state["progress"] < progress_hint:
                            self._state["progress"] = round(min(progress_hint, self._state["progress"] + 0.4), 1)
            code = proc.wait()
        finally:
            with self._lock:
                if self._proc is proc:
                    self._proc = None

        if self._is_cancelled():
            raise InterruptedError("安装已取消")
        return code, "\n".join(tail_lines)

    def _pip_install_with_mirrors(
        self,
        py_exe: Path,
        packages: list[str],
        *,
        mirrors: tuple[tuple[str, list[str]], ...],
        extra_args: list[str] | None = None,
        progress_hint: float | None = None,
        label: str,
    ) -> None:
        last_error = ""
        for mirror_name, mirror_flags in mirrors:
            if self._is_cancelled():
                raise InterruptedError("安装已取消")
            self._update(log=f"[{label}] 正在尝试 {mirror_name}...")
            cmd = [
                str(py_exe),
                "-m",
                "pip",
                "install",
                "--timeout",
                "30",
                "--retries",
                "2",
                *(extra_args or []),
                *packages,
                *mirror_flags,
            ]
            code, out = self._run_cmd(cmd, progress_hint=progress_hint)
            if code == 0:
                self._update(log=f"[{label}] 已通过 {mirror_name} 安装完成")
                return
            last_error = out[-800:]
            self._update(log=f"[{label}] {mirror_name} 失败，自动切换下一个镜像...")
        raise RuntimeError(f"{label}失败（已尝试所有国内镜像与官方源）: {last_error}")

    def _has_cuda_torch(self, py_exe: Path) -> bool:
        try:
            code, out = self._run_cmd(
                [str(py_exe), "-c", "import torch, torchaudio; print('CUDA_OK' if torch.version.cuda else 'CPU_ONLY')"]
            )
            return code == 0 and "CUDA_OK" in out
        except Exception:
            return False

    def _install_fairseq_pure_python(self, py_exe: Path) -> None:
        """Download fairseq-fixed from China PyPI mirror and install pure-Python without MSVC C++ Build Tools."""
        tmp_dir = Path(tempfile.mkdtemp(prefix="svs_fairseq_"))
        try:
            downloaded = False
            last_error = ""
            for mirror_name, mirror_flags in PYPI_MIRRORS:
                if self._is_cancelled():
                    raise InterruptedError("安装已取消")
                self._update(log=f"[fairseq] 正在从 {mirror_name} 下载源码包...")
                code, out = self._run_cmd(
                    [
                        str(py_exe),
                        "-m",
                        "pip",
                        "download",
                        "--no-deps",
                        "--timeout",
                        "30",
                        "--retries",
                        "2",
                        "fairseq-fixed",
                        "-d",
                        str(tmp_dir),
                        *mirror_flags,
                    ],
                    progress_hint=84.0,
                )
                if code == 0:
                    downloaded = True
                    break
                last_error = out[-600:]
            if not downloaded:
                raise RuntimeError(f"下载 fairseq-fixed 失败: {last_error}")

            archive = next(
                (p for p in tmp_dir.iterdir() if p.suffix in {".gz", ".zip"} or p.name.endswith(".tar.gz")),
                None,
            )
            if not archive:
                raise RuntimeError("未找到已下载的 fairseq-fixed 归档文件")

            extract_dir = tmp_dir / "src"
            extract_dir.mkdir(parents=True, exist_ok=True)
            if archive.suffix == ".zip":
                with zipfile.ZipFile(archive) as zf:
                    zf.extractall(extract_dir)
            else:
                with tarfile.open(archive, "r:*") as tf:
                    tf.extractall(extract_dir)

            setup_py = next(extract_dir.rglob("setup.py"), None)
            if not setup_py:
                raise RuntimeError("fairseq-fixed 归档中缺少 setup.py")

            self._update(log="[fairseq] 免编译模式：跳过未使用的 C++ 翻译扩展，直接安装纯 Python 核心...")
            _patch_setup_py_pure_python(setup_py)
            code, out = self._run_cmd(
                [
                    str(py_exe),
                    "-m",
                    "pip",
                    "install",
                    "--no-deps",
                    "--no-build-isolation",
                    str(setup_py.parent),
                ],
                progress_hint=87.0,
            )
            if code != 0:
                raise RuntimeError(f"安装免编译版 fairseq 失败: {out[-800:]}")
            self._update(log="[fairseq] 纯 Python 核心安装完成")
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def _run(self, job_id: str) -> None:
        venv_dir = self.target_venv_dir()
        py_exe = venv_python_path(venv_dir)
        base_python = Path(sys.executable).resolve()

        try:
            if getattr(sys, "frozen", False):
                raise RuntimeError("当前为精简打包运行态，未内置系统 Python 解释器；请使用完整桌面安装包或手动指定 SONG_VOICE_RVC_PYTHON")

            # Step 1: Create venv + pip 24.0 (China mirror first)
            self._update(progress=6.0, stage="venv", message="1/4 正在创建独立虚拟环境 .venv-rvc...", log=f"目标目录: {venv_dir}")
            if not py_exe.is_file():
                code, out = self._run_cmd([str(base_python), "-m", "venv", str(venv_dir)], progress_hint=14.0)
                if code != 0 or not py_exe.is_file():
                    raise RuntimeError(f"创建虚拟环境失败: {out[-800:]}")

            self._update(progress=16.0, stage="pip", message="1/4 正在通过国内镜像配置兼容版 pip 工具链...")
            self._pip_install_with_mirrors(
                py_exe,
                ["pip==24.0", "setuptools<71", "wheel"],
                mirrors=PYPI_MIRRORS,
                progress_hint=24.0,
                label="pip 工具链",
            )

            # Step 2: Install PyTorch (China cu128 mirrors first if NVIDIA GPU found, never pull CPU torch!)
            has_gpu = _detect_nvidia_gpu()
            if has_gpu:
                if self._has_cuda_torch(py_exe):
                    self._update(progress=58.0, stage="torch", message="2/4 已检测到 CUDA PyTorch，跳过重复下载", log="复用现有 CUDA PyTorch")
                else:
                    self._update(
                        progress=26.0,
                        stage="torch",
                        message="2/4 检测到 NVIDIA 显卡，正在通过国内镜像安装 PyTorch CUDA 12.8...",
                        log="优先使用南京大学 / 阿里云 / 上海交大 cu128 国内镜像源",
                    )
                    # Install pure-Python PyTorch runtime deps from China PyPI first
                    self._pip_install_with_mirrors(
                        py_exe,
                        ["filelock", "fsspec", "jinja2", "markupsafe", "mpmath", "networkx", "sympy", "typing-extensions"],
                        mirrors=PYPI_MIRRORS,
                        progress_hint=32.0,
                        label="PyTorch 基础依赖",
                    )
                    # On Windows, cu128 wheels bundle CUDA DLLs inside torch/lib; --no-deps prevents PyPI CPU fallback
                    torch_extra = ["--force-reinstall", "--no-deps"] if os.name == "nt" else ["--force-reinstall"]
                    self._pip_install_with_mirrors(
                        py_exe,
                        ["torch", "torchaudio"],
                        mirrors=TORCH_CU128_MIRRORS,
                        extra_args=torch_extra,
                        progress_hint=58.0,
                        label="PyTorch CUDA 12.8",
                    )
            else:
                self._update(progress=26.0, stage="torch", message="2/4 正在通过国内镜像安装 PyTorch (CPU 版)...")
                self._pip_install_with_mirrors(
                    py_exe,
                    ["torch", "torchaudio"],
                    mirrors=PYPI_MIRRORS,
                    progress_hint=55.0,
                    label="PyTorch CPU",
                )

            # Step 3: Install prebuilt RVC dependencies + pure-Python fairseq + rvc-python==0.1.5
            self._update(progress=60.0, stage="deps", message="3/4 正在通过国内镜像安装 rvc-python 及其免编译依赖...")
            core_deps = [
                "numpy<2",
                "scipy<1.14",
                "librosa>=0.9.1,<0.11",
                "soundfile",
                "faiss-cpu",
                "pyworld-prebuilt",
                "praat-parselmouth",
                "torchcrepe",
                "ffmpeg-python",
                "av",
                "einops",
                "local-attention",
                "loguru",
                "tqdm",
                "pydub",
                "requests",
                "omegaconf",
                "hydra-core",
                "bitarray",
                "cffi",
                "regex",
                "sacrebleu",
                "portalocker",
                "colorama",
                "tabulate",
                "lxml",
            ]
            self._pip_install_with_mirrors(
                py_exe,
                core_deps,
                mirrors=PYPI_MIRRORS,
                progress_hint=80.0,
                label="RVC 核心依赖",
            )
            self._install_fairseq_pure_python(py_exe)
            self._pip_install_with_mirrors(
                py_exe,
                ["rvc-python==0.1.5"],
                mirrors=PYPI_MIRRORS,
                extra_args=["--no-deps"],
                progress_hint=90.0,
                label="rvc-python",
            )

            # Step 4: Verify imports & GPU
            self._update(progress=92.0, stage="verify", message="4/4 正在验证 rvc_python 与推理加速状态...")
            verify_script = (
                "import json, torch, rvc_python, rvc_python.infer, fairseq, faiss, pyworld, parselmouth; "
                "print('VERIFY_OK:' + json.dumps({'torch': torch.__version__, 'cuda': bool(torch.cuda.is_available())}))"
            )
            code, out = self._run_cmd([str(py_exe), "-c", verify_script], progress_hint=98.0)
            if code != 0 or "VERIFY_OK:" not in out:
                raise RuntimeError(f"RVC 环境自检失败: {out[-800:]}")

            cuda_ok = False
            torch_ver: str | None = None
            for line in out.splitlines():
                if line.startswith("VERIFY_OK:"):
                    info = json.loads(line[len("VERIFY_OK:"):])
                    cuda_ok = bool(info.get("cuda"))
                    torch_ver = str(info.get("torch") or "")

            if self._on_installed:
                self._on_installed(py_exe)

            with self._lock:
                if self._cancelled:
                    return
                self._state.update(
                    {
                        "status": "ready",
                        "progress": 100.0,
                        "stage": "done",
                        "message": f"RVC 独立运行环境已就绪（PyTorch {torch_ver or ''} · {'CUDA 加速' if cuda_ok else 'CPU 模式'}）",
                        "error": None,
                        "cuda_available": cuda_ok,
                        "torch_version": torch_ver,
                        "finished_at": _now(),
                    }
                )
                self._logs.append("安装与自检全部通过，RVC 引擎已激活。")
        except InterruptedError:
            return
        except Exception as exc:
            with self._lock:
                if self._cancelled:
                    return
                self._state.update(
                    {
                        "status": "error",
                        "stage": "error",
                        "message": "RVC 运行环境安装失败",
                        "error": str(exc),
                        "finished_at": _now(),
                    }
                )
                self._logs.append(f"错误: {exc}")
