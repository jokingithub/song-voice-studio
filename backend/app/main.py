from __future__ import annotations

import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .api.origins import ApiOriginMiddleware
from .api.router import router
from .dependencies import Resources
from .lifespan import lifespan


app = FastAPI(title="Song Voice Studio API", version="0.1.0", lifespan=lifespan)
app.state.resources = Resources()
extra_origins = os.getenv("SONG_VOICE_ALLOWED_ORIGINS", "").split(",")
app.add_middleware(
    ApiOriginMiddleware,
    allow_origins=["tauri://localhost", *(origin.strip().rstrip("/") for origin in extra_origins if origin.strip())],
    allow_origin_regex=r"https?://(?:localhost|127\.0\.0\.1|\[::1\]|tauri\.localhost)(?::\d+)?",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(router, prefix="/api/v1")


# Optional same-origin SPA static UI mount for packaged desktop mode (Tauri 2 sidecar)
_static_dir_env = os.getenv("SONG_VOICE_STATIC_DIR", "").strip()
if _static_dir_env:
    _static_dir = Path(_static_dir_env).expanduser().resolve()
    _static_index = _static_dir / "index.html"
    if _static_index.is_file():
        _assets_dir = _static_dir / "assets"
        if _assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="studio-assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        def serve_spa_frontend(full_path: str) -> FileResponse:
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not Found")
            candidate = (_static_dir / full_path).resolve()
            try:
                candidate.relative_to(_static_dir)
                if full_path and candidate.is_file():
                    return FileResponse(candidate)
            except ValueError:
                pass
            return FileResponse(_static_index)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=False)
