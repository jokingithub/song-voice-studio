from unittest.mock import patch

import numpy as np
import soundfile as sf

from test_backend import BackendTestCase


class EditPreviewTests(BackendTestCase):
    def setUp(self):
        super().setUp()
        self.upload()
        vocal = self.db.create_artifact(self.project, self.audio_values("vocals"))
        self.request = {
            "base_artifact_id": vocal["id"],
            "vocal_artifact_id": vocal["id"],
            "segment_start_ms": 1000,
            "segment_end_ms": 1500,
            "conversion": {"engine": "rvc", "voice_model_id": "test"},
        }

    def test_preview_preserves_the_base_outside_both_fades(self):
        rate = 24000
        path = self.storage.project_dir(self.project) / "base.wav"
        samples = np.random.default_rng(12).uniform(-0.5, 0.5, (2 * rate, 2))
        sf.write(path, samples, rate, subtype="PCM_32")
        original, _ = sf.read(path)
        values = self.storage.describe_file(path, project_id=self.project, kind="converted_vocal")
        self.request["base_artifact_id"] = self.db.create_artifact(self.project, values)["id"]

        def convert(segment, folder, **kwargs):
            # Only the original stem contains this marker at the 1.25-second position.
            clip, clip_rate = sf.read(segment)
            self.assertEqual((clip_rate, clip.shape), (16000, (8000, 2)))
            np.testing.assert_array_equal(clip[4000], [0.25, -0.5])
            result = folder / "mono.wav"
            sf.write(result, np.full(8000, 0.25), clip_rate)
            return result

        engine = self.resources.models.rvc
        with patch.object(engine, "validate_request"), patch.object(engine, "convert", side_effect=convert):
            response = self.client.post(f"{self.base}/edits/preview", json=self.request)
        self.assertEqual(response.status_code, 202, response.text)
        job = self.db.get_job(response.json()["id"])
        self.assertEqual(job["status"], "completed", job)
        self.assertEqual(job["metrics"]["crossfade_ms"], 30)
        preview = self.db.get_artifact(job["metrics"]["preview_artifact_id"])
        edited, edited_rate = sf.read(self.storage.path_for_key(preview["storage_key"]))
        self.assertEqual((edited_rate, edited.shape), (rate, original.shape))
        start, end, fade = rate, rate * 3 // 2, rate * 30 // 1000
        np.testing.assert_array_equal(edited[:start], original[:start])
        np.testing.assert_array_equal(edited[end:], original[end:])
        np.testing.assert_allclose(edited[start + fade:end - fade], 0.25, atol=0.001)
        for index in (start + fade // 2, end - 1 - fade // 2):
            np.testing.assert_allclose(edited[index], (original[index] + 0.25) / 2, atol=0.001)
        np.testing.assert_array_equal(sf.read(path)[0], original)

    def test_stale_base_is_rejected_before_conversion(self):
        self.db.create_artifact(self.project, self.audio_values("converted_vocal"))
        with patch.object(self.resources.models.rvc, "validate_request") as validate:
            response = self.client.post(f"{self.base}/edits/preview", json=self.request)
        self.assertEqual(response.status_code, 409, response.text)
        validate.assert_not_called()
