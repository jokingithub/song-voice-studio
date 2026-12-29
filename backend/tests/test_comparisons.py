from __future__ import annotations

import io
from unittest.mock import patch

import numpy as np
import soundfile as sf

from test_backend import API, BackendTestCase


class ComparisonTests(BackendTestCase):
    def setUp(self):
        super().setUp()
        self.upload()
        vocal = self.db.create_artifact(self.project, self.audio_values("vocals"))
        self.payload = {
            "vocal_artifact_id": vocal["id"],
            "segment_start_ms": 1000,
            "segment_end_ms": 1500,
            "variants": [
                {"name": name, "conversion": {"engine": "rvc", "voice_model_id": name}}
                for name in ("quiet", "loud", "silent")
            ],
        }

    def test_same_excerpt_and_level_matching_with_silence_and_backing(self):
        backing = self.db.create_artifact(self.project, self.audio_values("instrumental"))
        self.payload["instrumental_artifact_id"] = backing["id"]
        engine = self.resources.models.rvc
        excerpts = []

        def convert(segment, folder, *, model_id, **kwargs):
            excerpts.append(segment)
            audio, rate = sf.read(segment)
            gain = {"quiet": 0.02, "loud": 1.6, "silent": 0}[model_id]
            output = folder / "converted.wav"
            sf.write(output, audio * gain, rate, subtype="FLOAT")
            return output

        with patch.object(engine, "validate_request"), patch.object(engine, "convert", side_effect=convert):
            response = self.client.post(f"{self.base}/comparisons", json=self.payload)
        self.assertEqual(response.status_code, 202, response.text)
        job = self.db.get_job(response.json()["id"])
        self.assertEqual(job["status"], "completed", job)
        self.assertEqual(len(set(excerpts)), 1)
        variants = job["metrics"]["variants"]
        self.assertEqual([item["name"] for item in variants], ["quiet", "loud", "silent"])
        for key in ("preview_artifact_id", "preview_mix_artifact_id"):
            levels = []
            for item in variants:
                clip = self.client.get(f"{API}/artifacts/{item[key]}/download")
                samples, rate = sf.read(io.BytesIO(clip.content))
                self.assertEqual(len(samples), rate // 2)
                self.assertLess(np.max(np.abs(samples)), 0.9)
                levels.append(float(np.sqrt(np.mean(samples ** 2))))
            self.assertGreater(levels[0], 0.01)
            self.assertAlmostEqual(levels[0], levels[1], places=4)
            if key == "preview_artifact_id":
                self.assertEqual(levels[2], 0)
            else:
                self.assertAlmostEqual(levels[0], levels[2], places=4)

    def test_cancelling_mid_comparison_skips_remaining_takes_and_publishes_nothing(self):
        engine = self.resources.models.rvc

        def convert(segment, folder, **kwargs):
            job_id = next(iter(self.resources.scheduler.active_jobs()))
            self.client.post(f"{API}/jobs/{job_id}/cancel")
            return segment

        with patch.object(engine, "validate_request"), patch.object(engine, "convert", side_effect=convert) as worker:
            response = self.client.post(f"{self.base}/comparisons", json=self.payload)
        job = self.db.get_job(response.json()["id"])
        self.assertEqual(job["status"], "cancelled", job)
        self.assertEqual(worker.call_count, 1)
        self.assertFalse((self.storage.preview_dir(self.project) / job["id"]).exists())
        self.assertFalse(any(item["kind"] == "preview" for item in self.db.list_artifacts(self.project)))
