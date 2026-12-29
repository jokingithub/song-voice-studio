from __future__ import annotations

import logging
import re
import shutil
import tempfile
import uuid
import zipfile
from contextlib import contextmanager
from pathlib import Path
from typing import TYPE_CHECKING, BinaryIO, Iterator

from fastapi import HTTPException, UploadFile

if TYPE_CHECKING:
    from ..engines.separator.engine import AudioSeparatorEngine
    from ..engines.rvc.engine import RvcEngine


def _filename(name: str) -> str:
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", Path(name).name.strip())


def _stage(source: BinaryIO, path: Path) -> None:
    with path.open("xb") as output:
        shutil.copyfileobj(source, output, 1024 * 1024)
    if not path.stat().st_size:
        raise HTTPException(400, f"文件为空：{path.name}")


@contextmanager
def publish_files(files: dict[Path, Path]) -> Iterator[None]:
    """Keep originals until the caller has verified the published catalog."""
    changed: list[tuple[Path, Path | None]] = []
    try:
        for staged, target in files.items():
            target.parent.mkdir(parents=True, exist_ok=True)
            backup = None
            if target.is_symlink() or (target.exists() and not target.is_file()):
                raise HTTPException(400, "目标文件路径无效")
            if target.exists():
                # Keep the backup outside the temporary staging directory. If a
                # reader locks the replacement on Windows it must remain recoverable.
                backup = target.with_name(f".{target.name}.{uuid.uuid4().hex}.previous")
                target.replace(backup)
            changed.append((target, backup))
            staged.replace(target)
        yield
    except BaseException:
        failures = []
        for target, backup in reversed(changed):
            try:
                if backup is not None:
                    backup.replace(target)
                else:
                    target.unlink(missing_ok=True)
            except OSError:
                failures.append(str(backup or target))
        if failures:
            raise HTTPException(409, "文件被占用，请检查以下模型文件并恢复备份：" + ", ".join(failures))
        raise
    else:
        for _, backup in changed:
            if backup is not None:
                try:
                    backup.unlink(missing_ok=True)
                except OSError:
                    logging.getLogger(__name__).exception("Unable to remove model backup %s", backup)


def store_base_file(upload: UploadFile, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".import-") as temporary:
        staged = Path(temporary) / "payload"
        _stage(upload.file, staged)
        staged.replace(target)


def _unpack_voice(upload: UploadFile, stage: Path, include_index: bool) -> Path:
    try:
        with zipfile.ZipFile(upload.file) as archive:
            members = [
                item for item in archive.infolist() if not item.is_dir()
                and not any(part.startswith(".") or part == "__MACOSX" for part in Path(item.filename).parts)
            ]
            weights = [item for item in members if item.filename.lower().endswith(".pth")]
            if len(weights) != 1:
                raise HTTPException(400, "请导入仅含一个 .pth 权重的压缩包")
            weight = weights[0]
            chosen = [weight]
            if include_index:
                indexes = [item for item in members if item.filename.lower().endswith(".index")]
                matching = [item for item in indexes if Path(item.filename).stem == Path(weight.filename).stem]
                candidates = matching or indexes
                if len(candidates) > 1:
                    raise HTTPException(400, "压缩包包含多个索引，请单独指定配套的 .index 文件")
                chosen.extend(candidates)
            if sum(item.file_size for item in chosen) > min(8 * 1024**3, shutil.disk_usage(stage).free):
                raise HTTPException(400, "模型解压大小超过 8 GiB 或可用磁盘空间")
            for member in chosen:
                with archive.open(member) as stream:
                    _stage(stream, stage / _filename(member.filename))
            return stage / _filename(weight.filename)
    except (zipfile.BadZipFile, RuntimeError, NotImplementedError) as exc:
        raise HTTPException(400, "模型压缩包已损坏、加密或格式不受支持") from exc


def import_model(
    engine: str, name: str | None, model_file: UploadFile, aux_file: UploadFile | None,
    rvc: RvcEngine, uvr: AudioSeparatorEngine,
) -> dict:
    filename = _filename(model_file.filename or "model.bin")
    suffix = Path(filename).suffix.lower()
    aux_name = _filename(aux_file.filename) if aux_file and aux_file.filename else ""
    if engine == "rvc":
        if suffix not in {".pth", ".zip"}:
            raise HTTPException(400, "RVC 模型需要 .pth 或 .zip 文件")
        if aux_name and not aux_name.lower().endswith(".index"):
            raise HTTPException(400, "RVC 附加文件仅支持 .index 索引文件")
        root = rvc.model_root
        slug = re.sub(r'[<>:"/\\|?*\x00-\x1f\s]+', "_", name or Path(filename).stem)[:80].strip("._")
        target = (root / (slug or "custom_rvc_voice")).resolve()
        if target.parent != root or target == rvc.base_model_root:
            raise HTTPException(400, "非法的 RVC 模型目录名")
        catalog = rvc.catalog_models
    elif engine == "uvr5":
        if suffix not in {".onnx", ".ckpt"}:
            raise HTTPException(400, "UVR5 模型需要 .onnx 或 .ckpt 文件")
        root = target = uvr.model_dir
        if aux_name:
            if Path(aux_name).suffix.lower() not in {".yaml", ".yml"}:
                raise HTTPException(400, "UVR5 配置文件仅支持 .yaml 或 .yml")
            aux_name = Path(filename).with_suffix(".yaml").name
        elif suffix == ".ckpt" and not (target / filename).with_suffix(".yaml").is_file():
            raise HTTPException(400, "导入 .ckpt 权重时请选择配套的 .yaml 配置文件")
        catalog = uvr.catalog_models
    else:
        raise HTTPException(400, "不支持该模型类型")

    with tempfile.TemporaryDirectory(dir=root, prefix=".import-") as temporary:
        stage = Path(temporary)
        if suffix == ".zip":
            weight = _unpack_voice(model_file, stage, include_index=not aux_name)
        else:
            weight = stage / filename
            _stage(model_file.file, weight)
        if aux_name and aux_file:
            _stage(aux_file.file, stage / aux_name)
        relative = (target / weight.name).relative_to(root).as_posix()
        with publish_files({path: target / path.name for path in stage.iterdir()}):
            items = catalog()
            model = next((item for item in items if relative in item.get("files", [])), None)
            if not model:
                raise HTTPException(400, "模型无法登记，请检查权重文件和配置")
            return {"engine": engine, "model": model, "items": items}
