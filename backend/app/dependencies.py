from __future__ import annotations

from typing import Annotated

from fastapi import Depends
from starlette.requests import HTTPConnection

from .audio.mixer import AudioMixer
from .core.database import Database
from .core.settings import DATABASE_PATH, RUNTIME_ROOT
from .core.storage import Storage
from .jobs.scheduler import JobScheduler
from .model_management.catalog import ModelCatalog
from .model_management.download import ModelDownloadManager
from .model_management.installer import RvcRuntimeInstaller


class Resources:
    """One set of engine instances and scheduling locks per desktop backend."""

    def __init__(self) -> None:
        self.database = Database(DATABASE_PATH)
        self.database.initialize()
        self.storage = Storage(RUNTIME_ROOT)
        self.models = ModelCatalog()
        self.mixer = AudioMixer()
        self.scheduler = JobScheduler(self.models.separator)
        self.downloads = ModelDownloadManager(self.models.engines)
        rvc = self.models.rvc
        self.rvc_runtime = RvcRuntimeInstaller(
            on_installed=rvc.reload_runtime,
            get_current_python=lambda: rvc.python_executable,
            is_runtime_ready=rvc._runtime_available,
            get_runtime_error=lambda: rvc._runtime_error,
        )


async def get_resources(connection: HTTPConnection) -> Resources:
    return connection.app.state.resources


ResourcesDep = Annotated[Resources, Depends(get_resources)]
