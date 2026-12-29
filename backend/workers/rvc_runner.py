from __future__ import annotations

import argparse
import shutil
from pathlib import Path
from types import SimpleNamespace


class _CachedIndex:
    def __init__(self, index, vectors):
        self.index = index
        self.ntotal = index.ntotal
        self.vectors = vectors
        self.used = False

    def search(self, *args, **kwargs):
        result = self.index.search(*args, **kwargs)
        self.used = True
        return result

    def reconstruct_n(self, start, count):
        return self.vectors[start : start + count]


def _cache_rvc_index(filename: str, version: str) -> _CachedIndex:
    import faiss
    from rvc_python.modules.vc import pipeline

    # The Windows FAISS filename API cannot open some Unicode paths. Read the
    # index before rvc-python's catch-all fallback silently disables retrieval.
    path = Path(filename).resolve()
    with path.open("rb") as stream:
        index = faiss.read_index(faiss.PyCallbackIOReader(stream.read))
    expected_dim = 256 if version == "v1" else 768
    if index.d != expected_dim or index.ntotal == 0:
        raise ValueError(f"RVC 索引为空或与 {version} 模型不匹配：{path.name}")
    cached = _CachedIndex(index, index.reconstruct_n(0, index.ntotal))

    def read_index(requested_path):
        if Path(requested_path).resolve() == path:
            return cached
        return faiss.read_index(requested_path)

    # Each runner owns one voice. Limit the override to its RVC pipeline.
    pipeline.faiss = SimpleNamespace(read_index=read_index)
    return cached


def _find_asset(root: Path, filename: str) -> Path | None:
    for candidate in (root / filename, root / "base_model" / filename):
        if candidate.is_file():
            return candidate.resolve()
    return None


def _prepare_base_assets(package_root: Path, model_root: Path) -> None:
    package_base = package_root / "base_model"
    package_base.mkdir(parents=True, exist_ok=True)
    for filename in ("hubert_base.pt", "rmvpe.pt", "rmvpe.onnx"):
        source = _find_asset(model_root, filename)
        if not source:
            if filename == "rmvpe.onnx":
                continue
            raise FileNotFoundError(f"RVC base asset is missing: {filename}")
        destination = package_base / filename
        if not destination.is_file() or destination.stat().st_size != source.stat().st_size:
            shutil.copy2(source, destination)


def _configure_checkpoint_loading(package_root: Path) -> None:
    """Allow fairseq's legacy loader only for the installed HuBERT checkpoint."""
    import torch

    hubert = (package_root / "base_model" / "hubert_base.pt").resolve()
    load = torch.load

    def load_checkpoint(f, *args, **kwargs):
        # fairseq passes an open file, while rvc-python passes a path.
        name = f if isinstance(f, (str, Path)) else getattr(f, "name", None)
        is_hubert = isinstance(name, (str, Path)) and Path(name).resolve() == hubert
        kwargs["weights_only"] = not is_hubert
        return load(f, *args, **kwargs)

    torch.load = load_checkpoint


def _detect_model_version(model_path: Path) -> str:
    try:
        import torch

        checkpoint = torch.load(model_path, map_location="cpu", weights_only=True)
        version = str(checkpoint.get("version", "")).lower()
        if version in {"v1", "v2"}:
            return version
    except Exception:
        pass
    return "v2"


def main() -> None:
    parser = argparse.ArgumentParser(description="Song Voice Studio RVC runner")
    parser.add_argument("--source", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--index", default="")
    parser.add_argument("--f0-method", default="rmvpe")
    parser.add_argument("--pitch-shift", type=int, default=0)
    parser.add_argument("--index-rate", type=float, default=0.75)
    parser.add_argument("--protect", type=float, default=0.33)
    parser.add_argument("--device", default="auto")
    parser.add_argument("--base-model-root", required=True)
    args = parser.parse_args()

    import torch

    import rvc_python
    import rvc_python.infer as infer_module

    # rvc-python tries to download its own base assets during construction.
    # The desktop application owns the model directory, so the assets are
    # copied into the installed package and network access is not needed here.
    infer_module.download_rvc_models = lambda _lib_dir: None
    package_root = Path(rvc_python.__file__).resolve().parent
    _prepare_base_assets(package_root, Path(args.base_model_root).resolve())
    _configure_checkpoint_loading(package_root)

    device = args.device
    if device == "auto":
        device = "cuda:0" if torch.cuda.is_available() else "cpu"
    model_path = Path(args.model).resolve()
    output_path = Path(args.output).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    version = _detect_model_version(model_path)
    index = _cache_rvc_index(args.index, version) if args.index and args.index_rate > 0 else None

    rvc = infer_module.RVCInference(
        device=device,
        model_path=str(model_path),
        index_path=args.index,
        version=version,
    )
    rvc.set_params(
        f0method=args.f0_method,
        f0up_key=args.pitch_shift,
        index_rate=args.index_rate,
        filter_radius=3,
        resample_sr=0,
        rms_mix_rate=0.25,
        protect=args.protect,
    )
    rvc.infer_file(str(Path(args.source).resolve()), str(output_path))
    if index is not None and not index.used:
        raise RuntimeError("RVC 未使用指定的音色索引，请检查索引文件或关闭索引重试")
    print(f"RVC output: {output_path}")


if __name__ == "__main__":
    main()
