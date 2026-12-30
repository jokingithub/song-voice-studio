"""RVC training API regressions, independent of the optional GPU environment."""
from __future__ import annotations

import io
import os
import sys
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import numpy as np
import soundfile as sf

from test_backend import API, BackendTestCase


class TrainingTests(BackendTestCase):
    def prepare(self):
        time_axis = np.arange(16000) / 16000
        tone = np.sin(440 * np.pi * time_axis) * 0.25
        buffer = io.BytesIO()
        sf.write(buffer, np.concatenate([tone, np.zeros(8000), tone]), 16000, format="WAV")
        upload = self.client.post(f"{self.base}/reference", files={"file": ("voice.wav", buffer.getvalue(), "audio/wav")})
        self.assertEqual(upload.status_code, 201, upload.text)
        response = self.client.post(f"{self.base}/training/prepare", json={
            "artifact_ids": [upload.json()["id"]], "denoise": True, "dereverb": True,
        })
        self.assertEqual(response.status_code, 202, response.text)
        job = self.db.get_job(response.json()["id"])
        self.assertEqual(job["status"], "completed", job)
        return job

    def test_prepare_keeps_origin_quality_and_downloadable_clips(self):
        job = self.prepare()
        self.assertEqual((job["type"], job["engine"], job["stage"]), ("training", "rvc-prepare", "slicing"))
        metrics = job["metrics"]
        self.assertEqual(len(metrics["clips"]), 2)
        for clip in metrics["clips"]:
            self.assertEqual(clip["recording_artifact_id"], metrics["artifact_ids"][0])
            self.assertEqual(clip["duration_ms"], clip["end_ms"] - clip["start_ms"])
            self.assertTrue(0 <= clip["score"] <= 100)
            self.assertTrue(clip["reasons"])
            item = self.db.get_project_artifact(self.project, clip["artifact_id"])
            self.assertEqual(item["kind"], "slice")
            download = self.client.get(f"{API}/artifacts/{item['id']}/download")
            self.assertEqual(len(download.content), item["size_bytes"])

    def test_rejects_unrelated_clips_stale_project_and_unsafe_export(self):
        self.upload()
        prep = self.prepare()
        other = self.prepare()
        clips = [clip["artifact_id"] for clip in prep["metrics"]["clips"]]
        payload = {"prepare_job_id": prep["id"], "clip_ids": clips}
        run = f"{self.base}/training/run"
        another = self.client.post(f"{API}/projects", json={"name": "other"}).json()["id"]
        self.assertEqual(self.client.post(f"{API}/projects/{another}/training/run", json=payload).status_code, 404)
        self.assertEqual(self.client.post(run, json={**payload, "prepare_job_id": other["id"]}).status_code, 409)
        self.assertEqual(self.client.post(run, json={**payload, "clip_ids": clips * 2}).status_code, 422)
        self.assertEqual(self.client.post(run, json={**payload, "resume_epoch": 1}).status_code, 422)
        for name in ("../voice", "D:/voices", "CON", "bad."):
            export = {"training_job_id": prep["id"], "epoch": 1, "name": name}
            self.assertEqual(self.client.post(f"{self.base}/training/export", json=export).status_code, 422)
        self.upload(filename="replacement.wav")
        self.assertEqual(self.client.post(run, json=payload).status_code, 409)

    def test_cancel_retains_selection_and_rejects_missing_checkpoint(self):
        prep = self.prepare()
        selected = prep["metrics"]["clips"][1]["artifact_id"]
        run = f"{self.base}/training/run"
        request = {"prepare_job_id": prep["id"], "clip_ids": [selected], "epochs": 4}
        started = threading.Event()

        def worker(engine, work, root, options, paths, report):
            from app.jobs.inference_process import cancel_event

            self.assertEqual(options["clip_ids"], [selected])
            self.assertEqual(len(paths), 1)
            report({"progress": 35, "message": "训练中", "metrics": {
                "epoch": 1, "losses": [{"epoch": 1, "loss": 1.25}], "checkpoints": [],
                "eta_seconds": 3, "vram_mb": 128,
            }})
            started.set()
            self.assertTrue(cancel_event.get().wait(8))
            raise InterruptedError("停止")

        with patch("app.engines.rvc.training.train", side_effect=worker), ThreadPoolExecutor(1) as pool:
            pending = pool.submit(self.client.post, run, json=request)
            self.assertTrue(started.wait(5))
            job = self.client.get(f"{self.base}/jobs?type=training").json()["items"][0]
            resume = {**request, "resume_job_id": job["id"]}
            self.assertEqual(self.client.post(run, json=resume).status_code, 409)
            stopped = self.client.post(f"{API}/jobs/{job['id']}/cancel").json()
            self.assertEqual(stopped["status"], "cancelled")
            self.assertEqual(stopped["metrics"]["epoch"], 1)
            self.assertEqual(pending.result(timeout=5).status_code, 202)
        self.assertEqual(self.client.post(run, json=resume).status_code, 404)
        changed = {**resume, "clip_ids": [prep["metrics"]["clips"][0]["artifact_id"]]}
        self.assertEqual(self.client.post(run, json=changed).status_code, 409)
        checkpoint = {"training_job_id": job["id"], "epoch": 1}
        listen = self.client.post(f"{self.base}/training/listen", json={**checkpoint, "artifact_id": selected})
        self.assertEqual(listen.status_code, 404)
        export = self.client.post(f"{self.base}/training/export", json={**checkpoint, "name": "test"})
        self.assertEqual(export.status_code, 404)

    @unittest.skipUnless(os.name == "nt", "Windows venv launcher regression")
    def test_cancelling_inference_releases_child_process_files(self):
        from app.jobs.inference_process import cancel_event, run_inference

        folder = self.storage.project_dir(self.project)
        child = "import time; open('ready', 'w').close(); time.sleep(10)"
        launcher = f"import subprocess, sys; subprocess.run([sys.executable, '-c', {child!r}])"
        stop = threading.Event()

        def run():
            token = cancel_event.set(stop)
            try:
                run_inference([sys.executable, "-c", launcher], cwd=folder, env=os.environ.copy())
            finally:
                cancel_event.reset(token)

        with ThreadPoolExecutor(1) as pool:
            pending = pool.submit(run)
            try:
                deadline = time.monotonic() + 5
                while not (folder / "ready").is_file() and time.monotonic() < deadline:
                    time.sleep(0.05)
                self.assertTrue((folder / "ready").is_file())
            finally:
                stop.set()
            with self.assertRaises(InterruptedError):
                pending.result(timeout=8)
        (folder / "ready").unlink()
        folder.rmdir()
