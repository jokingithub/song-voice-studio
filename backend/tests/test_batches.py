"""Batch workflows use the regular job scheduler and isolated project storage."""
from __future__ import annotations

import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from test_backend import API, BackendTestCase, wav


BATCHES = f"{API}/batches"


def separate(source, folder, **options):
    return {kind: shutil.copyfile(source, folder / f"{kind}.wav") for kind in ("vocals", "instrumental")}


class BatchTests(BackendTestCase):
    def new_item(self):
        project = self.client.post(f"{API}/projects", json={"name": "第二项"}).json()
        source = self.client.post(
            f"{API}/projects/{project['id']}/source", files={"file": ("second.wav", wav(), "audio/wav")},
        ).json()
        return {"project_id": project["id"], "source_artifact_id": source["id"]}

    def test_retry_reuses_stems_and_skips_other_files(self):
        first = {
            "project_id": self.project, "source_artifact_id": self.upload()["id"],
            "conversion": {"engine": "rvc", "voice_model_id": "voice"}, "mix": {"format": "wav"},
        }
        second = self.new_item()
        models = self.resources.models
        with (
            patch.object(models.separator, "separate", side_effect=separate) as separator,
            patch.object(models.rvc, "convert", side_effect=FileNotFoundError("缺少权重")) as convert,
        ):
            response = self.client.post(BATCHES, json={"items": [first, second]})
            self.assertEqual(response.status_code, 202, response.text)
            url = f"{BATCHES}/{response.json()['id']}"
            failed, done = self.client.get(url).json()["items"]
            self.assertEqual(
                (failed["status"], failed["stage"], failed["error_message"]), ("failed", "conversion", "缺少权重")
            )
            self.assertEqual((done["status"], done["project_id"]), ("completed", second["project_id"]))
            self.assertEqual(self.client.post(f"{url}/items/{done['id']}/retry").status_code, 409)
            convert.side_effect = lambda source, folder, **options: shutil.copyfile(source, folder / "voice.wav")
            self.assertEqual(self.client.post(f"{url}/items/{failed['id']}/retry").status_code, 202)
            result = self.client.get(url).json()
            self.assertEqual(separator.call_count, 2)
        self.assertEqual(result["status"], "completed")
        output, unchanged = result["items"]
        self.assertEqual(done, unchanged)
        self.assertEqual((output["progress"], output["stage"]), (100, "mixing"))
        download = self.client.get(f"{API}/artifacts/{output['output_artifact_id']}/download")
        self.assertEqual(download.content, self.storage.path_for_key(output["output_path"]).read_bytes())

    def test_cancel_queued_and_running_items_before_late_results(self):
        first = {"project_id": self.project, "source_artifact_id": self.upload()["id"]}
        payload = {"items": [first, self.new_item()]}
        started, release = threading.Event(), threading.Event()

        def wait_for_cancel(source, folder, **options):
            started.set()
            if not release.wait(10):
                raise TimeoutError("Test worker was never released")
            return separate(source, folder)

        with (
            patch.object(self.resources.models.separator, "separate", side_effect=wait_for_cancel) as worker,
            ThreadPoolExecutor(max_workers=1) as pool,
        ):
            pending = pool.submit(self.client.post, BATCHES, json=payload)
            try:
                self.assertTrue(started.wait(5))
                batch = self.client.get(BATCHES).json()["items"][0]
                url = f"{BATCHES}/{batch['id']}"
                running, queued = batch["items"]
                self.assertEqual((running["status"], queued["status"]), ("running", "queued"))
                self.assertEqual(self.client.post(BATCHES, json=payload).status_code, 409)
                result = self.client.post(f"{url}/items/{queued['id']}/cancel").json()
                self.assertEqual(result["items"][1]["status"], "cancelled")
                self.assertEqual(self.client.post(f"{url}/cancel").json()["status"], "cancelled")
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=5).status_code, 202)
            self.assertEqual(worker.call_count, 1)
        self.assertEqual(self.client.get(url).json()["status"], "cancelled")
        self.assertEqual([item["kind"] for item in self.db.list_artifacts(self.project)], ["source"])

    def test_restart_between_stages_and_replaced_source(self):
        item = {"project_id": self.project, "source_artifact_id": self.upload()["id"], "mix": {}}
        with (
            patch.object(self.resources.models.separator, "separate", side_effect=separate),
            patch("app.services.batch_service.advance_item", return_value=None),
        ):
            batch = self.client.post(BATCHES, json={"items": [item]}).json()
        url = f"{BATCHES}/{batch['id']}"
        self.db.initialize()
        self.db.recover_interrupted_jobs()
        interrupted = self.client.get(url).json()["items"][0]
        self.assertEqual(interrupted["status"], "failed")
        self.upload(filename="replacement.wav")
        self.assertEqual(self.client.post(f"{url}/items/{interrupted['id']}/retry").status_code, 409)
        self.assertEqual(self.client.post(BATCHES, json={"items": [item]}).status_code, 409)
        self.assertEqual(self.client.post(BATCHES, json={"items": [item, item]}).status_code, 422)
