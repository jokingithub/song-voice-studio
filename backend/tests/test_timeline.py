from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from unittest.mock import patch

import numpy as np
import soundfile as sf

from test_backend import BackendTestCase


def tone(hz: float, rate: int, seconds: int = 2) -> np.ndarray:
    return (0.15 * np.sin(2 * np.pi * hz * np.arange(rate * seconds) / rate)).astype(np.float32)


def peak_hz(samples: np.ndarray, rate: int) -> float:
    spectrum = np.abs(np.fft.rfft(samples * np.hanning(len(samples)), n=rate * 4))
    return float(np.argmax(spectrum) / 4)


def clip(artifact_id, *, start=0, end=1000, position=0, **options):
    return {
        "id": "line", "artifact_id": artifact_id, "start_ms": start, "end_ms": end,
        "position_ms": position, **options,
    }


def track(name, *clips, **options):
    return {"id": name, "name": name, "clips": list(clips), **options}


class TimelineTests(BackendTestCase):
    def setUp(self):
        super().setUp()
        self.timeline = f"{self.base}/timeline"

    def add_audio(self, name, samples, rate, kind="reference"):
        path = self.storage.project_dir(self.project) / f"{name}.wav"
        sf.write(path, samples, rate, subtype="FLOAT")
        values = self.storage.describe_file(path, project_id=self.project, kind=kind)
        return self.db.create_artifact(self.project, values)["id"]

    def save(self, tracks, revision=0):
        result = self.client.put(self.timeline, json={"revision": revision, "tracks": tracks})
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def render(self, revision=1, *, status="completed", **options):
        result = self.client.post(f"{self.timeline}/render", json={"revision": revision, **options})
        self.assertEqual(result.status_code, 202, result.text)
        job = self.db.get_job(result.json()["id"])
        self.assertEqual((job["type"], job["stage"], job["status"]), ("timeline", "rendering", status), job)
        return job

    def audio(self, artifact_id, kind="processed"):
        artifact = self.db.get_project_artifact(self.project, artifact_id)
        self.assertEqual(artifact["kind"], kind)
        samples, rate = sf.read(self.storage.path_for_key(artifact["storage_key"]), always_2d=True)
        self.assertEqual((rate, samples.shape[1]), (48000, 2))
        return samples

    def test_reopen_concurrent_save_undo_and_source_replacement(self):
        source = self.upload()["id"]
        self.assertEqual(self.client.get(self.timeline).json(), {"revision": 0, "tracks": []})
        self.assertEqual(self.client.post(f"{self.timeline}/render", json={"revision": 0}).status_code, 409)
        first = self.save([track("主唱", clip(source, position=300, tuning={"scale": "minor", "root": 5}), pan=0.3)])
        self.db.initialize()
        self.assertEqual(self.client.get(self.timeline).json(), first)
        self.assertEqual(first["revision"], 1)

        def change_pan(pan):
            changed = deepcopy(first)
            changed["tracks"][0]["pan"] = pan
            return self.client.put(self.timeline, json=changed).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(change_pan, [-1, 1])), [200, 409])
        for action in ("undo", "render"):
            self.assertEqual(self.client.post(f"{self.timeline}/{action}", json={"revision": 1}).status_code, 409)
        restored = self.client.post(f"{self.timeline}/undo", json={"revision": 2}).json()
        self.assertEqual(restored, {**first, "revision": 3})
        empty = self.client.post(f"{self.timeline}/undo", json={"revision": 3}).json()
        self.assertEqual(empty, {"revision": 4, "tracks": []})
        self.assertEqual(self.client.post(f"{self.timeline}/undo", json={"revision": 4}).status_code, 409)
        saved = self.save(first["tracks"], revision=4)
        self.upload(filename="replacement.wav")
        reset = self.client.get(self.timeline).json()
        self.assertGreater(reset["revision"], saved["revision"])
        self.assertEqual(reset["tracks"], [])
        self.assertEqual(self.client.put(self.timeline, json=saved).status_code, 409)
        self.assertEqual(self.client.put(self.timeline, json={**saved, "revision": reset["revision"]}).status_code, 409)
        self.assertEqual(self.client.post(f"{self.timeline}/undo", json={"revision": reset["revision"]}).status_code, 409)

    def test_invalid_or_unowned_inputs_do_not_advance_revision(self):
        source = self.upload()["id"]
        other = self.db.create_project("另一个项目", "song_conversion")
        foreign = self.db.create_artifact(other["id"], self.audio_values("reference"))
        cases = [
            (404, clip(foreign["id"])), (404, clip("missing")), (422, clip(source, end=2001)),
            (422, clip(source, end=0)), (422, clip(source, fade_in_ms=1100)), (422, clip(source, position=-1)),
            (422, clip(source, tuning={"curve": [{"time_ms": 1300, "midi": 61}]})),
            (422, clip(source, tuning={"curve": [{"time_ms": 50, "midi": 61}, {"time_ms": 10, "midi": 62}]})),
            (422, clip(source, conversion={"engine": "seedvc", "reference_artifact_id": source})),
        ]
        for status, item in cases:
            with self.subTest(item=item):
                result = self.client.put(self.timeline, json={"revision": 0, "tracks": [track("A", item)]})
                self.assertEqual(result.status_code, status, result.text)
        self.assertEqual(self.client.get(self.timeline).json(), {"revision": 0, "tracks": []})
        self.assertEqual(self.client.get("/api/v1/projects/missing/timeline").status_code, 404)

    def test_aligned_stems_pan_gains_fades_solo_and_exact_preview(self):
        a = self.add_audio("a", np.full(48000, 0.125), 48000)
        b = self.add_audio("b", np.full(24000, 0.2), 24000)
        half = 20 * np.log10(0.5)
        tracks = [
            track("A", clip(a, fade_out_ms=250), pan=-1),
            track("B", clip(b, position=750, gain_db=half, fade_in_ms=250), gain_db=half, pan=1),
        ]
        self.save(tracks)
        result = self.render()["metrics"]
        self.assertEqual((result["revision"], result["reused_clips"]), (1, 0))
        mix = self.audio(result["mix_artifact_id"])
        stems = {item["track_id"]: self.audio(item["artifact_id"], "stem") for item in result["stems"]}
        self.assertEqual(mix.shape, (84000, 2))
        np.testing.assert_allclose(stems["A"] + stems["B"], mix, atol=1e-6)
        np.testing.assert_allclose(mix[24000], [0.125, 0], atol=1e-4)
        np.testing.assert_allclose(mix[42000], [0.0625, 0.025], atol=1e-4)
        np.testing.assert_allclose(mix[60000], [0, 0.05], atol=1e-4)
        audition = self.render(preview=True, start_ms=780, end_ms=1200, export_stems=False)["metrics"]
        self.assertEqual((audition["stems"], audition["reused_clips"]), ([], 2))
        np.testing.assert_array_equal(self.audio(audition["mix_artifact_id"]), mix[780 * 48 : 1200 * 48])
        tracks[1]["solo"] = True
        self.save(tracks, revision=1)
        solo = self.render(2)["metrics"]
        np.testing.assert_array_equal(self.audio(solo["mix_artifact_id"]), stems["B"])
        tracks[1]["mute"] = True
        self.save(tracks, revision=2)
        muted = self.render(3)["metrics"]
        np.testing.assert_array_equal(self.audio(muted["mix_artifact_id"]), stems["A"])

    def test_only_changed_line_or_replaced_model_needs_another_conversion(self):
        source = self.add_audio("original", tone(220, 16000), 16000, kind="source")
        prompt = self.upload("reference")["id"]
        tracks = [
            track("A", clip(source, conversion={"engine": "rvc", "voice_model_id": "test"})),
            track("B", clip(source, start=1000, end=2000, position=700,
                            conversion={"engine": "seedvc", "reference_artifact_id": prompt})),
        ]
        self.save(tracks)
        weights = self.storage.project_dir(self.project) / "test.pth"
        weights.write_bytes(b"model")

        def rvc_copy(segment, output_dir, **options):
            self.assertEqual(options["model_id"], "test")
            self.assertEqual(sf.info(segment).frames, 16000)
            return segment

        def seed_copy(segment, reference, output_dir, **options):
            self.assertEqual(reference, self.storage.path_for_key(self.db.get_artifact(prompt)["storage_key"]))
            self.assertEqual(sf.info(segment).frames, 16000)
            return segment

        models = self.resources.models
        with (
            patch.object(models.rvc, "validate_request", return_value=("test", weights, None, "rmvpe")),
            patch.object(models.rvc, "convert", side_effect=rvc_copy) as rvc,
            patch.object(models.seed_vc, "resolve_model", return_value=("seedvc", None, None, {})),
            patch.object(models.seed_vc, "convert", side_effect=seed_copy) as seed,
        ):
            self.assertEqual(self.render()["metrics"]["reused_clips"], 0)
            tracks[0]["clips"][0]["conversion"]["pitch_shift"] = 3
            tracks[1]["clips"][0].update(position_ms=1000, gain_db=-4)
            self.save(tracks, revision=1)
            self.assertEqual(self.render(2)["metrics"]["reused_clips"], 1)
            self.assertEqual((rvc.call_count, seed.call_count), (2, 1))
            weights.write_bytes(b"new model")
            self.assertEqual(self.render(2)["metrics"]["reused_clips"], 1)
            self.assertEqual((rvc.call_count, seed.call_count), (3, 1))

    def test_key_target_strength_local_curve_and_octave_are_audible(self):
        source = self.add_audio("note", tone(220, 24000), 24000)
        other = self.add_audio("between", tone(315, 24000), 24000)
        curve = [{"time_ms": 500, "midi": 69}, {"time_ms": 1500, "midi": 69}]
        self.save([
            track("curve", clip(source, end=2000, tuning={"target_midi": 57, "curve": curve})),
            track("half", clip(source, tuning={"target_midi": 69, "strength": 0.5})),
            track("octave", clip(source, pitch_shift=-12)),
            track("major", clip(other, tuning={"scale": "major"})),
            track("minor", clip(other, tuning={"scale": "minor"})),
        ])
        result = self.render()["metrics"]
        stems = {item["track_id"]: self.audio(item["artifact_id"], "stem")[:, 0] for item in result["stems"]}
        for name, expected in (("half", 311.13), ("octave", 110), ("major", 329.63), ("minor", 311.13)):
            self.assertAlmostEqual(peak_hz(stems[name][4800:43200], 48000), expected, delta=2)
        for start, expected in ((100, 220), (700, 440), (1600, 220)):
            samples = stems["curve"][start * 48 : (start + 300) * 48]
            self.assertAlmostEqual(peak_hz(samples, 48000), expected, delta=2)

    def test_edit_during_publish_cancels_job_and_removes_unpublished_files(self):
        source = self.upload()["id"]
        self.save([track("A", clip(source))])
        complete = self.db.complete_job

        def edit_then_finish(*args, **kwargs):
            from app.core.timeline import load_timeline, save_timeline

            previous = load_timeline(self.db, self.project, 1)
            save_timeline(self.db, self.project, previous, [])
            complete(*args, **kwargs)

        with patch.object(self.db, "complete_job", side_effect=edit_then_finish):
            job = self.render(status="cancelled")
        self.assertIsNone(job["metrics"])
        self.assertFalse((self.storage.project_dir(self.project) / "timeline" / job["id"]).exists())
        self.assertEqual([item["id"] for item in self.db.list_artifacts(self.project)], [source])
