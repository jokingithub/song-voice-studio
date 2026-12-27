from __future__ import annotations

import argparse
import shutil
from pathlib import Path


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


def _detect_model_version(model_path: Path) -> str:
    try:
        import torch

        try:
            checkpoint = torch.load(model_path, map_location="cpu", weights_only=False)
        except TypeError:
            checkpoint = torch.load(model_path, map_location="cpu")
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

    # PyTorch 2.6+ defaults torch.load(..., weights_only=True), which breaks
    # fairseq's legacy hubert_base.pt checkpoint loader unless weights_only=False.
    _orig_torch_load = torch.load

    def _compat_torch_load(*load_args, **load_kwargs):
        if "weights_only" not in load_kwargs:
            load_kwargs["weights_only"] = False
        return _orig_torch_load(*load_args, **load_kwargs)

    torch.load = _compat_torch_load  # type: ignore[assignment]

    import rvc_python
    import rvc_python.infer as infer_module

    # rvc-python tries to download its own base assets during construction.
    # The desktop application owns the model directory, so the assets are
    # copied into the installed package and network access is not needed here.
    infer_module.download_rvc_models = lambda _lib_dir: None
    package_root = Path(rvc_python.__file__).resolve().parent
    _prepare_base_assets(package_root, Path(args.base_model_root).resolve())

    device = args.device
    if device == "auto":
        device = "cuda:0" if torch.cuda.is_available() else "cpu"
    model_path = Path(args.model).resolve()
    output_path = Path(args.output).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    version = _detect_model_version(model_path)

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
    print(f"RVC output: {output_path}")


if __name__ == "__main__":
    main()
