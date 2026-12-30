from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from test_backend import API, BackendTestCase


class VersionTests(BackendTestCase):
    def setUp(self):
        super().setUp()
        self.upload()
        self.stem = self.db.create_artifact(self.project, self.audio_values("vocals"))
        self.settings = {
            "name": "  副歌  ",
            "conversion": {"engine": "rvc", "voice_model_id": "singer", "pitch_shift": 3},
            "mix": {"vocal_gain_db": 2, "format": "mp3"},
        }

    def preview(self):
        payload = {
            "base_artifact_id": self.stem["id"], "vocal_artifact_id": self.stem["id"],
            "segment_start_ms": 500, "segment_end_ms": 1500, "conversion": self.settings["conversion"],
        }
        engine = self.resources.models.rvc
        with patch.object(engine, "validate_request"), patch.object(engine, "convert", side_effect=lambda path, *a, **kw: path):
            response = self.client.post(f"{self.base}/edits/preview", json=payload)
        self.assertEqual(response.status_code, 202, response.text)
        job = self.db.get_job(response.json()["id"])
        self.assertEqual(job["status"], "completed", job)
        return f"{self.base}/edits/{job['id']}/apply"

    def test_presets_and_versions_are_independent_and_survive_reopen(self):
        url = f"{API}/presets"
        self.assertEqual(self.client.post(url, json=dict(self.settings, name="  ")).status_code, 422)
        preset = self.client.post(url, json=self.settings).json()
        self.assertEqual(preset["name"], "副歌")
        self.assertEqual(self.client.get(url).json()["items"][0], preset)
        result = self.client.post(f"{self.base}/versions", json=self.settings)
        self.assertEqual(result.status_code, 201, result.text)
        version = result.json()
        self.assertEqual(version["vocal_artifact_id"], self.stem["id"])
        self.assertEqual(self.client.delete(f"{url}/{preset['id']}").status_code, 204)
        self.db.initialize()
        versions = self.client.get(f"{self.base}/versions").json()
        self.assertEqual(versions, {"items": [version], "active_version_id": version["id"]})
        self.assertEqual(version["conversion"]["pitch_shift"], 3)
        self.assertEqual(version["mix"]["format"], "mp3")

    def test_concurrent_apply_and_undo_survive_cache_cleanup(self):
        url = self.preview()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.client.post(url, json={}), range(2)))
        for response in results:
            self.assertEqual(response.status_code, 201, response.text)
        applied = results[0].json()
        self.assertEqual(applied, results[1].json())
        self.assertEqual(len(self.client.get(f"{self.base}/versions").json()["items"]), 2)
        self.assertEqual(len(list(self.storage.conversion_dir(self.project).rglob("*.wav"))), 1)
        self.client.post(f"{API}/settings/cleanup-previews")
        self.assertEqual(self.client.post(url, json={}).json(), applied)
        download = self.client.get(f"{API}/artifacts/{applied['vocal_artifact_id']}/download")
        self.assertEqual(download.status_code, 200)
        self.db.create_artifact(self.project, self.audio_values("mix"))
        restore = self.client.post(f"{self.base}/versions/{applied['parent_version_id']}/restore")
        self.assertEqual(restore.json()["vocal_artifact_id"], self.stem["id"])
        self.assertEqual([a["kind"] for a in self.db.list_artifacts(self.project)], ["source", "vocals"])
        self.assertEqual(len(self.db.list_artifacts(self.project, include_history=True)), 4)
        self.assertEqual(self.client.delete(self.base).status_code, 204)

    def test_stale_edit_and_foreign_versions_cannot_replace_the_current_vocal(self):
        url = self.preview()
        version = self.client.post(f"{self.base}/versions", json=self.settings).json()
        other = self.db.create_project("另一首歌", "song_conversion")["id"]
        restore = f"/versions/{version['id']}/restore"
        self.assertEqual(self.client.post(f"{API}/projects/{other}{restore}").status_code, 404)
        self.db.create_artifact(self.project, self.audio_values("vocals"))
        self.assertEqual(self.client.post(url, json={}).status_code, 409)
        self.assertEqual(self.client.post(self.base + restore).status_code, 409)
        self.assertEqual(self.client.get(f"{self.base}/versions").json(), {"items": [], "active_version_id": None})
        self.assertFalse(list(self.storage.conversion_dir(self.project).iterdir()))

    def test_restore_while_mixing_supersedes_pending_output(self):
        original = self.client.post(f"{self.base}/versions", json=self.settings).json()
        self.db.create_artifact(self.project, self.audio_values("converted_vocal"))
        job_id = self.db.create_job(self.project, "mixing", "audio-mixer")["id"]
        self.db.update_job(job_id, status="running")
        self.client.post(f"{self.base}/versions/{original['id']}/restore")
        self.db.complete_job(job_id, {"mix_artifact_id": self.audio_values("mix")}, "done", project_status="mixed")
        self.assertEqual(self.db.get_job(job_id)["status"], "cancelled")
        self.assertEqual(self.db.get_project(self.project)["status"], "separated")
