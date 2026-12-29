"""Script revision, local inference contracts, and a short video sync regression."""
from __future__ import annotations

import asyncio
import io
import json
import shutil
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from unittest import skipUnless
from unittest.mock import patch

import numpy as np
import soundfile as sf

from test_backend import API, BackendTestCase


class ScriptTests(BackendTestCase):
    def script(self):
        response = self.client.get(f"{self.base}/script")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def save(self, document, expected=200):
        response = self.client.put(f"{self.base}/script", json=document)
        self.assertEqual(response.status_code, expected, response.text)
        return response.json()

    def job(self, path, expected="completed", **kwargs):
        response = self.client.post(f"{self.base}/{path}", **kwargs)
        self.assertEqual(response.status_code, 202, response.text)
        job = self.client.get(f"{API}/jobs/{response.json()['id']}").json()
        self.assertEqual(job["status"], expected, job)
        return job["metrics"]

    def preview(self, text):
        response = self.client.post(f"{self.base}/script/import", json={"text": text})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["lines"]

    def test_script_import_subtitles_and_concurrent_saves(self):
        initial = self.script()
        self.assertEqual((initial["revision"], initial["lines"], initial["roles"]), (0, [], []))
        lines = self.preview("甲：你好\n\n乙: Hi")
        self.assertEqual([line["speaker"] for line in lines], ["甲", "乙"])
        self.assertEqual(lines[0]["end_ms"], lines[1]["start_ms"])
        lines = self.preview(
            "\ufeff1\r\n00:00:00,123 --> 00:00:01,987\r\n甲：你好\r\n朋友\r\n\r\n"
            "2\n00:01:00.500 --> 00:01:02,000\n乙: See you!"
        )
        self.assertEqual(lines[0]["text"], "你好\n朋友")
        self.assertEqual(lines[1]["start_ms"], 60500)
        lines[1]["translation"] = "再见！"
        response = self.client.post(f"{self.base}/script/subtitles", json={"lines": lines[::-1]})
        self.assertIn("attachment", response.headers["content-disposition"])
        self.assertEqual(response.content.decode(),
                         "1\n00:00:00,123 --> 00:00:01,987\n你好\n朋友\n\n2\n00:01:00,500 --> 00:01:02,000\n再见！\n\n")
        self.assertEqual(initial, self.script())
        initial["lines"] = lines
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda _: self.client.put(f"{self.base}/script", json=initial), range(2)))
        self.assertEqual(sorted(response.status_code for response in results), [200, 409])
        self.db.initialize()
        self.assertEqual(self.script(), dict(initial, revision=1))
        bad = self.client.post(f"{self.base}/script/import", json={"text": "1\n00:01:00,000 --> 00:00:01,000\nHi"})
        self.assertEqual(bad.status_code, 422)

    def test_reject_inconsistent_or_foreign_references(self):
        source = self.upload()
        other = self.db.create_project("other", "text_dubbing")
        foreign = self.db.create_artifact(other["id"], self.audio_values("reference"))["id"]
        document = self.script()
        document["lines"] = self.preview("甲：台词")
        self.save(dict(document, background_artifact_id=foreign), 404)
        self.save(dict(document, video_artifact_id=source["id"]), 422)
        self.save(dict(document, lines=document["lines"] * 2), 422)
        role = {"name": "甲", "prompt_artifact_id": source["id"]}
        self.save(dict(document, roles=[role, role]), 422)
        document["lines"][0]["selected_artifact_id"] = source["id"]
        self.save(document, 422)
        document["lines"][0]["versions"] = [source["id"]]
        self.save(document, 422)
        document["lines"] = self.preview("甲：手工校对的文本")
        document = self.save(dict(document, roles=[role], background_artifact_id=source["id"]))
        self.upload(filename="changed.wav")
        updated = self.script()
        self.assertEqual(updated["lines"], document["lines"])
        self.assertFalse(updated["roles"])
        self.assertIsNone(updated["background_artifact_id"])
        self.save(document, 409)
        self.save(dict(updated, background_artifact_id=source["id"]), 409)
        self.upload(filename="another.wav")
        self.save(updated, 409)
        self.assertEqual(self.script()["revision"], updated["revision"] + 1)
        self.assertEqual(self.client.post(f"{self.base}/transcription", json={"artifact_id": foreign}).status_code, 404)

    @skipUnless(shutil.which("ffmpeg"), "requires FFmpeg")
    def test_transcription_and_translation_only_return_previews(self):
        prompt = self.upload("reference")
        saved = self.save(dict(self.script(), lines=self.preview("已有校对")))

        def transcribe(audio, language, speakers):
            self.assertEqual((sf.info(audio).samplerate, sf.info(audio).channels), (16000, 1))
            self.assertEqual((language, speakers), ("auto", 2))
            return {"segments": [{"start_ms": 100, "end_ms": 1200, "speaker": "甲", "text": "你好"}], "language": "zh"}

        with patch("app.engines.whisper.engine.ScriptEngine.transcribe", side_effect=transcribe):
            result = self.job("transcription", json={"artifact_id": prompt["id"], "speakers": 2})
        self.assertEqual(result["text"], "你好")
        self.assertTrue(result["segments"][0]["id"])
        with patch("app.engines.whisper.engine.ScriptEngine.translate", return_value=["Hello!"]) as translate:
            translated = self.job("script/translate", json={"target_language": "en", "lines": result["segments"]})
            translate.assert_called_once_with(["你好"], "en", False)
            self.assertEqual(translated["lines"][0], dict(result["segments"][0], translation="Hello!"))
            self.job("script/translate", json={"target_language": "en", "lines": translated["lines"], "polish": True})
            translate.assert_called_with(["Hello!"], "en", True)
        self.assertEqual(saved, self.script())

    @staticmethod
    def fake_synthesis(**options):
        output = options["output_dir"] / "tts.wav"
        signal = np.sin(2 * np.pi * 310 * np.arange(12_000) / 24_000) * 0.45
        sf.write(output, signal, 24_000)
        return output

    def test_stale_synthesis_is_discarded_and_retry_succeeds(self):
        role = {"name": "甲", "prompt_artifact_id": self.upload("reference")["id"], "prompt_text": "原文"}
        document = self.save(dict(self.script(), roles=[role], lines=self.preview("甲：一\n甲：二")))
        line_id = document["lines"][0]["id"]

        def racing_edit(**options):
            document["lines"][0]["translation"] = "One"
            self.save(document)
            return self.fake_synthesis(**options)

        with patch.object(self.resources.models.tts, "synthesize", side_effect=racing_edit):
            self.job("script/synthesize", "cancelled", json={"revision": 1, "line_id": line_id})
        self.assertFalse(list((self.storage.project_dir(self.project) / "dubbing").iterdir()))
        self.assertEqual(len(self.db.list_artifacts(self.project)), 1)
        document = self.script()
        with patch.object(self.resources.models.tts, "synthesize", side_effect=self.fake_synthesis) as synthesize:
            result = self.job("script/synthesize", json={"revision": 2, "line_id": line_id})
            self.assertEqual(synthesize.call_args.kwargs["text"], "One")
            self.assertEqual(synthesize.call_args.kwargs["mode"], "zero_shot")
        self.assertEqual(result["duration_ms"], 500)
        self.assertEqual(self.script(), document)
        document["lines"][1]["versions"] = [result["audio_artifact_id"]]
        self.save(document, 422)

    def test_cancel_queued_video_removes_staged_upload(self):
        waiting = threading.Event()
        acquire = self.resources.scheduler.gpu.acquire

        async def hold_lane():
            waiting.set()
            await asyncio.sleep(8)
            return await acquire()

        with patch.object(self.resources.scheduler.gpu, "acquire", hold_lane), ThreadPoolExecutor(1) as pool:
            pending = pool.submit(self.client.post, f"{self.base}/video", files={"file": ("test.mp4", b"queued")})
            self.assertTrue(waiting.wait(5))
            jobs = self.client.get(f"{self.base}/jobs?type=video").json()["items"]
            self.assertEqual(jobs[0]["status"], "queued")
            self.assertEqual(len(list(self.storage.root.glob("video-*.mp4"))), 1)
            cancelled = self.client.post(f"{API}/jobs/{jobs[0]['id']}/cancel")
            self.assertEqual(cancelled.json()["status"], "cancelled")
            self.assertEqual(pending.result(timeout=5).status_code, 202)
        self.assertFalse(list(self.storage.root.glob("video-*.mp4")))

    @skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires FFmpeg and FFprobe")
    def test_video_import_and_render_keeps_frame_times_and_subtitle_positions(self):
        directory = self.storage.project_dir(self.project)
        video = directory / "scene.mp4"
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=s=64x64:r=25:d=3",
            "-f", "lavfi", "-i", "anullsrc=sample_rate=44100:d=3", "-c:v", "mpeg4", "-c:a", "aac", str(video),
        ], check=True)

        def separate(audio, folder, **kwargs):
            samples, rate = sf.read(audio)
            self.assertEqual(len(samples), rate * 3)
            sf.write(folder / "speech.wav", samples, rate)
            sf.write(folder / "bg.wav", samples + 0.02, rate)
            return {"vocals": folder / "speech.wav", "instrumental": folder / "bg.wav"}

        with patch.object(self.resources.models.separator, "separate", side_effect=separate):
            imported = self.job("video", files={"file": ("scene.MP4", video.read_bytes())})
        self.assertEqual(imported["duration_ms"], 3000)
        self.assertFalse(list(self.storage.root.glob("video-*.mp4")))
        role = {"name": "甲", "prompt_artifact_id": self.upload("reference")["id"], "instruction": "轻声"}
        lines = self.preview("甲：开头\n甲：中间\n甲：结尾")
        for line, start in zip(lines, (100, 1100, 2500)):
            line.update(start_ms=start, end_ms=start + 400)
        doc = self.save(dict(self.script(), lines=lines, roles=[role], video_artifact_id=imported["video_artifact_id"],
                             background_artifact_id=imported["background_artifact_id"]))
        with patch.object(self.resources.models.tts, "synthesize", side_effect=self.fake_synthesis) as synthesize:
            for index in (0, 1, 2, 1):
                line = doc["lines"][index]
                take = self.job("script/synthesize", json={"revision": doc["revision"], "line_id": line["id"]})
                self.assertEqual(synthesize.call_args.kwargs["mode"], "instruct")
                self.assertEqual(take["overrun_ms"], 100)
                line["versions"].append(take["audio_artifact_id"])
                line["selected_artifact_id"] = take["audio_artifact_id"]
                doc = self.save(doc)
        self.assertEqual([len(line["versions"]) for line in self.script()["lines"]], [1, 2, 1])
        result = self.job("script/render", json={"revision": doc["revision"], "include_video": True, "background_gain_db": -6})
        self.assertEqual([item["overrun_ms"] for item in result["overruns"]], [100] * 3)
        audio = self.client.get(f"{API}/artifacts/{result['audio_artifact_id']}/download").content
        samples, rate = sf.read(io.BytesIO(audio))
        self.assertEqual(samples.shape, (3 * rate, 2))
        for start in (100, 1100, 2500):
            offset = rate * start // 1000
            self.assertAlmostEqual(np.mean(samples[offset - 500:offset]), 0.01, places=3)
            self.assertGreater(np.std(samples[offset:offset + rate // 3]), 0.1)
            self.assertLess(np.std(samples[offset + rate * 4 // 10:offset + rate // 2]), 0.001)
        output = self.storage.path_for_key(self.db.get_artifact(result["video_artifact_id"])["storage_key"])
        streams = json.loads(subprocess.check_output([
            "ffprobe", "-v", "error", "-show_entries", "stream=codec_type,codec_name,duration", "-of", "json", str(output),
        ]))["streams"]
        self.assertEqual([stream["codec_name"] for stream in streams], ["mpeg4", "aac", "mov_text"])
        self.assertAlmostEqual(float(streams[0]["duration"]), 3.0, places=3)
        captions = self.client.get(f"{API}/artifacts/{result['subtitle_artifact_id']}/download").content.decode()
        self.assertIn("00:00:02,500 --> 00:00:02,900\n结尾", captions)
        unaligned = self.job("script/render", json={"revision": doc["revision"], "align": False})
        self.assertIsNone(unaligned["video_artifact_id"])
        audio = self.client.get(f"{API}/artifacts/{unaligned['audio_artifact_id']}/download").content
        self.assertGreater(np.std(sf.read(io.BytesIO(audio))[0][-2500:]), 0.1)

        # A single selected take preserves the silent slots and all three captions.
        doc["background_artifact_id"] = None
        doc["lines"][0]["selected_artifact_id"] = None
        doc["lines"][2]["selected_artifact_id"] = None
        doc = self.save(doc)
        partial = self.job("script/render", json={"revision": doc["revision"]})
        self.assertEqual(partial["overruns"], [{"line_id": lines[1]["id"], "overrun_ms": 100}])
        audio = self.client.get(f"{API}/artifacts/{partial['audio_artifact_id']}/download").content
        samples, rate = sf.read(io.BytesIO(audio))
        self.assertEqual(len(samples), round(2.9 * rate))
        self.assertFalse(samples[:rate].any())
        self.assertFalse(samples[-rate:].any())
        self.assertGreater(np.std(samples[rate:2 * rate]), 0.1)
        self.assertEqual(self.client.get(f"{API}/artifacts/{partial['subtitle_artifact_id']}/download").text, captions)

    @skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires FFmpeg and FFprobe")
    def test_mkv_has_no_codec_delay_and_corrupt_upload_leaves_no_files(self):
        from app.audio.video import extract_audio, mux_video, video_duration

        folder = self.storage.project_dir(self.project)
        video, audio, captions, output = (folder / name for name in ("input.mkv", "mix.wav", "lines.srt", "out.mkv"))
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=s=64x64:r=25:d=1",
            "-f", "lavfi", "-i", "sine=frequency=350:duration=1", "-c:v", "mpeg4", "-c:a", "flac", str(video),
        ], check=True)
        duration = video_duration(video)
        extract_audio(video, audio, duration)
        captions.write_text("1\n00:00:00,150 --> 00:00:00,750\n对白\n\n", encoding="utf-8")
        mux_video(video, audio, captions, output, duration)
        self.assertEqual(video_duration(output), duration)
        decoded = subprocess.check_output([
            "ffmpeg", "-v", "error", "-i", str(output), "-map", "0:a:0", "-f", "f32le", "pipe:1",
        ])
        np.testing.assert_array_equal(np.frombuffer(decoded, dtype="<f4"), sf.read(audio, dtype="float32")[0].ravel())
        with self.assertLogs("app.jobs.scheduler", level="ERROR"):
            self.job("video", "failed", files={"file": ("bad.mkv", b"invalid")})
        self.assertFalse(list(self.storage.root.glob("video-*.mkv")))
        self.assertFalse(list((folder / "video").iterdir()))
        self.assertFalse(self.db.list_artifacts(self.project))
