"""Generate Tauri desktop icons (.ico + .png) from studio-preview brand-logo.jpg."""

from __future__ import annotations

import sys
from pathlib import Path


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    src = root / "frontend" / "public" / "assets" / "brand-logo.jpg"
    out_dir = root / "apps" / "desktop" / "src-tauri" / "icons"
    out_dir.mkdir(parents=True, exist_ok=True)

    if not src.is_file():
        print(f"[error] Brand logo not found: {src}", file=sys.stderr)
        return 1

    try:
        from PIL import Image
    except ImportError:
        print("[warn] Pillow is not installed; skipping icon generation. Install with: pip install pillow", file=sys.stderr)
        return 2

    img = Image.open(src).convert("RGBA")
    side = min(img.width, img.height)
    left = (img.width - side) // 2
    top = (img.height - side) // 2
    square = img.crop((left, top, left + side, top + side))

    for size in (32, 128, 256):
        resized = square.resize((size, size), Image.Resampling.LANCZOS)
        resized.save(out_dir / f"{size}x{size}.png")
    square.resize((256, 256), Image.Resampling.LANCZOS).save(out_dir / "icon.png")
    square.save(
        out_dir / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print(f"[ok] Generated desktop icons in {out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
