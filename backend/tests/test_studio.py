"""Regression coverage for silence, selected ranges, leveling and source ownership."""
from __future__ import annotations

import io

import numpy as np
import soundfile as sf

from test_backend import API, BackendTestCase


class StudioTests(BackendTestCase):
    def recording(self):
        sample_rate = 16000
        t = np.arange(sample_rate) / sample_rate
        voice = 0.15 * np.sin(2 * np.pi * 220 * t)
        samples = np.concatenate([voice, np.zeros(8000), voice])
        data = io.BytesIO()
        sf.write(data, samples, sample_rate, format="WAV")
        response = self.client.post(self.base + "/source", files={"file": ("recording.wav", data.getvalue())})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["id"]

    def process(self, action, **options):
        response = self.client.post(f"{self.base}/{action}", json=options)
        self.assertEqual(response.status_code, 202, response.text)
        job = self.client.get(f"{API}/jobs/" + response.json()["id"]).json()
        self.assertEqual(job["status"], "completed", job.get("error_message"))
        return job["metrics"]

    def test_analysis_tracks_silence_in_absolute_time_and_rejects_stale_comparison(self):
        source = self.recording()
        result = self.process("analysis", artifact_id=source, start_ms=1000, end_ms=1500)
        self.assertTrue(all(frame["hz"] is None for frame in result["pitch"]))
        self.assertIsNone(result["lufs"])
        self.assertTrue(result["reasons"])
        self.assertEqual(result["pitch"][0]["time_ms"], 1000)
        result = self.process("analysis", artifact_id=source, compare_artifact_id=source)
        self.assertAlmostEqual(result["similarity"], 1, places=3)
        self.assertAlmostEqual(result["range_hz"][0], 220, delta=1)
        spectrum = result["spectrogram"]
        self.assertEqual(len(spectrum["frequencies_hz"]), len(spectrum["db"]))
        self.assertEqual(len(spectrum["times_ms"]), len(spectrum["db"][0]))
        replacement = self.upload()
        response = self.client.post(self.base + "/analysis", json={
            "artifact_id": replacement["id"], "compare_artifact_id": source,
        })
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.client.post(self.base + "/analysis", json={
            "artifact_id": replacement["id"], "end_ms": 9999,
        }).status_code, 422)

    def test_restoration_selects_exact_range_and_slices_keep_source_offsets(self):
        source = self.recording()
        slices = self.process("slices", artifact_id=source, padding_ms=0)["slices"]
        expected = [(0, 1000), (1500, 2500)]
        self.assertEqual([(clip["start_ms"], clip["end_ms"]) for clip in slices], expected)
        result = self.process("restoration", artifact_id=slices[1]["artifact_id"], start_ms=100, end_ms=900,
                              denoise=False, target_lufs=-16)
        self.assertAlmostEqual(result["input_lufs"], result["matched_lufs"], delta=0.05)
        self.assertAlmostEqual(result["output_lufs"], -16, delta=0.05)
        for key in ("original_artifact_id", "matched_artifact_id", "processed_artifact_id"):
            self.assertEqual(self.db.get_artifact(result[key])["duration_ms"], 800)
        self.assertEqual(self.db.get_source_artifact(self.project)["id"], source)
        history = self.client.get(self.base + "/jobs?type=slicing").json()["items"]
        self.assertEqual(len(history), 1)
        self.assertEqual(history[0]["metrics"]["slices"], slices)

    def test_minimum_clip_length_and_invalid_ranges(self):
        source = self.recording()
        invalid = self.client.post(self.base + "/slices", json={
            "artifact_id": source, "min_clip_ms": 300, "max_clip_ms": 200,
        })
        self.assertEqual(invalid.status_code, 422)
        empty = self.process("slices", artifact_id=source, min_clip_ms=1400)
        self.assertEqual(empty["slices"], [])
        tight = self.process("slices", artifact_id=source, min_clip_ms=700, max_clip_ms=800, padding_ms=0)
        self.assertEqual([(s["start_ms"], s["end_ms"]) for s in tight["slices"]], [(0, 800), (1500, 2300)])
        self.assertEqual(self.client.post(self.base + "/restoration", json={
            "artifact_id": source, "start_ms": 100, "end_ms": 75,
        }).status_code, 422)
