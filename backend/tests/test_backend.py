"""Desktop backend regression checks with isolated storage and synthetic audio."""
from __future__ import annotations

import io
import os
import shutil
import sqlite3
import sys
import tempfile
import threading
import types
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect


API = "/api/v1"


def wav() -> bytes:
    samples = np.zeros((32000, 2), dtype="float32")
    samples[20000:20100] = [0.25, -0.5]
    buffer = io.BytesIO()
    sf.write(buffer, samples, 16000, format="WAV")
    return buffer.getvalue()


class BackendTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(cls.enterClassContext(tempfile.TemporaryDirectory())).resolve()
        paths = {
            "DATA_ROOT": root, "RUNTIME_ROOT": root / "runtime", "DATABASE": root / "test.sqlite3",
            "MODEL_ROOT": root / "models", "UVR5_MODEL_DIR": root / "uvr5", "RVC_MODEL_ROOT": root / "rvc",
            "RVC_BASE_MODEL_ROOT": root / "rvc/base_model", "SEED_VC_MODEL_ROOT": root / "seedvc",
            "COSYVOICE_MODEL_ROOT": root / "cosyvoice", "STATIC_DIR": root / "ui", "LOG_DIR": root / "logs",
        }
        settings = {f"SONG_VOICE_{key}": str(value) for key, value in paths.items()}
        settings["SONG_VOICE_ALLOWED_ORIGINS"] = "https://studio.example"
        paths["STATIC_DIR"].mkdir()
        (paths["STATIC_DIR"] / "index.html").write_text("studio", encoding="utf-8")
        cls.enterClassContext(patch.dict(os.environ, settings))
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        cls.addClassCleanup(sys.path.pop, 0)
        # Each test class has its own runtime and must re-read its environment.
        if "app" not in sys.modules:
            cls.addClassCleanup(cls.unload_app)
        from app import main

        cls.resources = main.app.state.resources
        cls.db = cls.resources.database
        cls.storage = cls.resources.storage
        locations = (cls.db.path, cls.storage.root, cls.resources.models.separator.model_dir, cls.resources.models.rvc.model_root)
        if any(not path.resolve().is_relative_to(root) for path in locations):
            raise RuntimeError("The app was already configured outside the temporary test directory")
        cls.client = cls.enterClassContext(TestClient(main.app))

    @staticmethod
    def unload_app():
        for key in list(sys.modules):
            if key == "app" or key.startswith("app."):
                sys.modules.pop(key, None)

    def setUp(self):
        self.project = self.client.post(f"{API}/projects", json={"name": self._testMethodName}).json()["id"]
        self.base = f"{API}/projects/{self.project}"

    def upload(self, kind="source", filename="original.wav"):
        result = self.client.post(f"{self.base}/{kind}", files={"file": (filename, wav(), "audio/wav")})
        self.assertEqual(result.status_code, 201, result.text)
        return result.json()

    def audio_values(self, kind):
        path = self.storage.project_dir(self.project) / f"{kind}.wav"
        path.write_bytes(wav())
        return self.storage.describe_file(path, project_id=self.project, kind=kind)


class BackendTests(BackendTestCase):
    def test_desktop_fallback_runs_after_api_routes(self):
        self.assertEqual(self.client.get("/projects/new").text, "studio")
        self.assertEqual(self.client.get(f"{API}/health").json()["status"], "ok")
        self.assertEqual(self.client.get(f"{API}/missing").status_code, 404)
        for engine in ("seedvc", "rvc"):
            with self.client.websocket_connect(f"{API}/realtime/{engine}") as session:
                session.send_json({"type": "invalid"})
                self.assertEqual(session.receive_json()["code"], "REALTIME_SESSION_FAILED")

    def test_replacing_source_isolates_history_and_late_jobs(self):
        first = self.upload()
        old = self.db.create_artifact(self.project, self.audio_values("converted_vocal"))
        reference = self.upload("reference")
        job_id = self.db.create_job(self.project, "mixing", "audio-mixer")["id"]
        self.db.update_job(job_id, status="running")
        current = self.upload(filename="new.wav")
        self.db.complete_job(job_id, {"mix_artifact_id": self.audio_values("mix")}, "done", project_status="mixed")
        self.assertEqual(self.db.get_job(job_id)["status"], "cancelled")
        self.assertEqual(self.db.get_project(self.project)["status"], "draft")
        self.assertIsNone(self.db.get_project_artifact(self.project, old["id"]))
        self.assertEqual([a["id"] for a in self.db.list_artifacts(self.project)], [reference["id"], current["id"]])
        history = self.client.get(f"{self.base}/artifacts?include_history=true").json()["items"]
        self.assertEqual(history[1]["source_artifact_id"], first["id"])
        self.assertEqual(self.client.get(history[1]["download_url"]).content, wav())

    def test_mix_finishing_after_new_separation_cannot_replace_it(self):
        self.upload()
        vocals = self.db.create_artifact(self.project, self.audio_values("vocals"))
        backing = self.db.create_artifact(self.project, self.audio_values("instrumental"))
        mix = self.resources.mixer.mix

        def finish_separation(*args, **kwargs):
            result = mix(*args, **kwargs)
            job_id = self.db.create_job(self.project, "separation", "audio-separator")["id"]
            self.db.update_job(job_id, status="running")
            folder = self.storage.separation_dir(self.project) / job_id
            folder.mkdir()
            outputs = {}
            for kind in ("vocals", "instrumental"):
                path = folder / f"{kind}.wav"
                path.write_bytes(wav())
                outputs[kind] = self.storage.describe_file(path, project_id=self.project, kind=kind)
            self.db.complete_job(job_id, outputs, "done", project_status="separated")
            return result

        with patch.object(self.resources.mixer, "mix", side_effect=finish_separation):
            result = self.client.post(f"{self.base}/mix", json={
                "vocal_artifact_id": vocals["id"], "instrumental_artifact_id": backing["id"],
            })
        self.assertEqual(self.db.get_job(result.json()["id"])["status"], "cancelled")
        self.assertEqual(self.db.get_project(self.project)["status"], "separated")
        self.assertFalse(list(self.storage.mix_dir(self.project).iterdir()))

    def test_legacy_database_migrates_once_and_recovers_abandoned_jobs(self):
        original = self.upload()
        vocals = self.db.create_artifact(self.project, self.audio_values("vocals"))
        self.upload(filename="next.wav")
        job = self.db.create_job(self.project, "separation", "audio-separator")
        # Simulate the schema stored by pre-upgrade desktops on a private copy.
        from app.core.database import Database

        legacy = Database(self.storage.root / "legacy.sqlite3")
        with self.db.connection() as source, legacy.connection() as target:
            source.backup(target)
            target.execute("ALTER TABLE artifacts DROP COLUMN source_artifact_id")
            target.execute("ALTER TABLE jobs DROP COLUMN source_artifact_id")
            target.execute("ALTER TABLE jobs DROP COLUMN owner_pid")
        legacy.initialize()
        legacy.initialize()
        legacy.recover_interrupted_jobs()
        self.assertEqual(legacy.get_artifact(vocals["id"])["source_artifact_id"], original["id"])
        self.assertIsNone(legacy.get_project_artifact(self.project, vocals["id"]))
        self.assertEqual(legacy.get_job(job["id"])["error_code"], "JOB_INTERRUPTED")

    def test_partial_output_and_late_success_cannot_be_published(self):
        self.upload()
        job_id = self.db.create_job(self.project, "separation", "audio-separator")["id"]
        self.db.update_job(job_id, status="running")
        values = self.audio_values("vocals")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.complete_job(job_id, {"lead": values, "backing": dict(values, storage_key=None)}, "done")
        self.client.post(f"{API}/jobs/{job_id}/cancel")
        self.db.complete_job(job_id, {"lead": values}, "late")
        self.db.update_job(job_id, status="failed")
        self.assertEqual(self.db.get_job(job_id)["status"], "cancelled")
        self.assertEqual([item["kind"] for item in self.db.list_artifacts(self.project)], ["source"])

    def test_stereo_stems_preserve_channels_and_sample_count(self):
        samples, rate = sf.read(io.BytesIO(wav()), dtype="float32", always_2d=True)
        folder = self.storage.project_dir(self.project)
        for layout in (samples, np.asfortranarray(samples), samples.T):
            self.resources.models.separator._write_stem(folder, rate, "stem.wav", layout)
            saved, saved_rate = sf.read(folder / "stem.wav")
            self.assertEqual(saved_rate, rate)
            np.testing.assert_array_equal(saved, samples)

    def test_preview_reads_only_selection_and_cleanup_skips_active_files(self):
        self.upload()
        vocals = self.db.create_artifact(self.project, self.audio_values("vocals"))
        backing = self.db.create_artifact(self.project, self.audio_values("instrumental"))
        request = {
            "vocal_artifact_id": vocals["id"], "instrumental_artifact_id": backing["id"],
            "segment_start_ms": 1000, "segment_end_ms": 2000,
        }
        read = sf.SoundFile.read
        reads = []

        def trace_read(stream, frames=-1, **options):
            reads.append((stream.tell(), frames))
            return read(stream, frames, **options)

        with patch.object(sf.SoundFile, "read", trace_read):
            result = self.client.post(f"{self.base}/mix/preview", json=request)
        job = self.db.get_job(result.json()["id"])
        self.assertEqual(job["status"], "completed", job)
        self.assertEqual(reads[:2], [(16000, 16000), (16000, 16000)])
        preview = self.db.get_artifact(job["metrics"]["mix_artifact_id"])
        active = self.db.create_job(self.project, "mixing", "audio-mixer-preview")
        busy = self.storage.preview_dir(self.project) / active["id"] / "active.wav"
        busy.parent.mkdir()
        busy.write_bytes(wav())
        result = self.client.post(f"{API}/settings/cleanup-previews").json()
        self.assertGreaterEqual(result["freed_bytes"], preview["size_bytes"])
        self.assertFalse(self.storage.path_for_key(preview["storage_key"]).exists())
        self.assertIsNone(self.db.get_artifact(preview["id"]))
        self.assertTrue(busy.is_file())

    def test_import_rolls_back_weights_and_config_on_catalog_failure(self):
        engine = self.resources.models.separator
        weight = engine.model_dir / "studio.ckpt"
        config = weight.with_suffix(".yaml")
        weight.write_bytes(b"original weight")
        config.write_bytes(b"original config")
        with patch.object(engine, "catalog_models", return_value=[]):
            result = self.client.post(f"{API}/models/import", data={"engine": "uvr5"}, files={
                "model_file": (weight.name, b"new"), "aux_file": (config.name, b"new config"),
            })
        self.assertEqual(result.status_code, 400)
        self.assertEqual(weight.read_bytes(), b"original weight")
        self.assertEqual(config.read_bytes(), b"original config")

    def test_incomplete_uvr_download_keeps_previous_model_pair(self):
        engine = self.resources.models.separator
        names = engine.MODEL_DEFINITIONS["bs-roformer"]["files"]
        weight, config = (engine.model_dir / name for name in names)
        weight.write_bytes(b"previous")
        config.write_bytes(b"previous")
        cache = self.storage.root / "cached.ckpt"
        cache.write_bytes(b"updated")

        def fetch(*, repo_id, filename, local_dir):
            if filename.endswith(".ckpt"):
                return str(cache)
            raise OSError("Connection interrupted")

        hub = types.SimpleNamespace(hf_hub_download=fetch)
        with patch.dict(sys.modules, {"huggingface_hub": hub}), self.assertRaises(OSError):
            engine.download_model("bs-roformer")
        self.assertEqual(weight.read_bytes(), b"previous")
        self.assertEqual(config.read_bytes(), b"previous")
        self.assertEqual(cache.read_bytes(), b"updated")

    def test_index_lookup_and_removal_respect_shared_indexes(self):
        engine = self.resources.models.rvc
        for name in ("a", "b"):
            folder = engine.model_root / name
            folder.mkdir()
            (folder / "voice.pth").write_bytes(b"weights")
            (folder / "voice.index").write_bytes(b"index")
        (folder / "other.pth").write_bytes(b"weights")
        for index_id in ("voice.index", "b/voice.index"):
            _, _, index = engine.resolve_model("b__voice", index_id)
            self.assertEqual(index, folder / "voice.index")
        engine.delete_model("b__other")
        self.assertTrue((folder / "voice.index").is_file())

    def test_reference_vault_prefers_latest_copy(self):
        self.upload("reference", "one.wav")
        latest = self.upload("reference", "two.wav")
        items = self.client.get(f"{API}/references?limit_projects=1").json()["items"]
        self.assertEqual([item["artifact_id"] for item in items], [latest["id"]])
        self.assertEqual(self.client.get(items[0]["download_url"]).content, wav())

    def test_browser_origin_policy_covers_http_and_websockets(self):
        for origin in ("http://127.0.0.1:45123", "http://localhost:5173", "https://studio.example"):
            response = self.client.get(self.base, headers={"Origin": origin})
            self.assertEqual(response.headers["access-control-allow-origin"], origin)
        headers = {"Origin": "https://localhost.example"}
        self.assertEqual(self.client.post(f"{self.base}/source", headers=headers).status_code, 403)
        with self.assertRaises(WebSocketDisconnect):
            with self.client.websocket_connect(f"{API}/realtime/rvc", headers=headers):
                self.fail("Connection should have been rejected")

    def test_gpu_queue_cancellation_releases_waiter_and_discards_running_output(self):
        self.upload()
        started, waiting, release = threading.Event(), threading.Event(), threading.Event()
        gpu = self.resources.scheduler.gpu
        acquire = gpu.acquire

        async def observe_queue():
            if gpu.locked():
                waiting.set()
            return await acquire()

        def separate(source, folder, **kwargs):
            started.set()
            if not release.wait(10):
                raise TimeoutError("Test worker was never released")
            return {kind: shutil.copyfile(source, folder / f"{kind}.wav") for kind in ("vocals", "instrumental")}

        engine = self.resources.models.separator
        with (
            patch.object(gpu, "acquire", observe_queue),
            patch.object(engine, "resolve_model"),
            patch.object(engine, "separate", side_effect=separate) as worker,
            ThreadPoolExecutor(max_workers=2) as pool,
        ):
            first = pool.submit(self.client.post, f"{self.base}/separation", json={})
            try:
                self.assertTrue(started.wait(5))
                second = pool.submit(self.client.post, f"{self.base}/separation", json={})
                self.assertTrue(waiting.wait(5))
                self.assertEqual(self.client.delete(self.base).status_code, 409)
                with self.db.connection() as connection:
                    jobs = connection.execute("SELECT id FROM jobs WHERE project_id=?", (self.project,)).fetchall()
                for job in jobs:
                    response = self.client.post(f"{API}/jobs/{job['id']}/cancel")
                    self.assertEqual(response.json()["status"], "cancelled")
                self.assertEqual(second.result(timeout=3).status_code, 202)
            finally:
                release.set()
            self.assertEqual(first.result(timeout=3).status_code, 202)
        self.assertEqual(worker.call_count, 1)
        self.assertFalse(list(self.storage.separation_dir(self.project).iterdir()))
        self.assertEqual(self.client.delete(self.base).status_code, 204)

    def test_file_errors_leave_the_database_and_uploads_consistent(self):
        with patch.object(self.db, "create_artifact", side_effect=LookupError("Project was deleted")):
            result = self.client.post(f"{self.base}/source", files={"file": ("original.wav", wav())})
        self.assertEqual(result.status_code, 404)
        self.assertFalse(list(self.storage.source_dir(self.project).iterdir()))
        original = self.upload()
        with patch.object(Path, "rename", side_effect=PermissionError()):
            self.assertEqual(self.client.delete(self.base).status_code, 409)
        self.assertEqual(self.client.get(original["download_url"]).content, wav())
