"""Check real WebSocket framing, effects isolation and atomic recording publication."""
from __future__ import annotations

import io
from unittest.mock import AsyncMock, Mock, patch

import numpy as np
import soundfile as sf

from test_backend import API, BackendTestCase


class EchoProcess:
    model_id = "synthetic"

    async def start(self):
        return {"block_frames": 1600, "sample_rate": 16000}

    async def process_frame(self, audio):
        data = np.frombuffer(audio, dtype="<f4") * 0.5
        return data.tobytes(), {"type": "metrics", "inference_ms": 10}

    async def stop(self):
        pass

    async def close(self):
        pass


class RealtimeToolsTests(BackendTestCase):
    def setUp(self):
        super().setUp()
        self.enterContext(patch("app.api.realtime.prepare_rvc", new=AsyncMock(return_value=EchoProcess())))
        self.frame = (np.sin(np.arange(1600) * 0.05) * 0.5).astype("<f4")

    def open_stream(self):
        session = self.enterContext(self.client.websocket_connect(API + "/realtime/rvc"))
        session.send_json({"type": "start", "voice_model_id": "synthetic"})
        self.assertEqual(session.receive_json()["type"], "ready")
        return session

    def read_track(self, artifact_id):
        response = self.client.get(f"{API}/artifacts/{artifact_id}/download")
        self.assertEqual(response.status_code, 200)
        return sf.read(io.BytesIO(response.content), dtype="float32")[0]

    def test_live_pitch_requires_worker_ack_and_invalid_values_keep_stream_open(self):
        from app.engines.rvc.realtime import RealtimeRvcProcess
        from app.schemas import RvcRealtimeStartRequest

        engine = self.resources.models.rvc
        model = engine.model_root / "synthetic.pth"
        with patch.object(engine, "resolve_model", return_value=("synthetic", model, None)):
            process = RealtimeRvcProcess(engine, RvcRealtimeStartRequest(voice_model_id="synthetic"))
        process.ready = {"block_frames": 1600, "sample_rate": 16000, "pitch_supported": True, "pitch_shift": 0}
        process.process = Mock()
        process.start = AsyncMock(return_value=process.ready)
        process.close = AsyncMock()
        self.enterContext(patch("app.api.realtime.prepare_rvc", new=AsyncMock(return_value=process)))
        write = self.enterContext(patch("app.engines.rvc.realtime.write_message"))
        read = self.enterContext(patch("app.engines.rvc.realtime.read_message"))
        session = self.open_stream()
        for value in (-25, 25, True, 1.5, None):
            session.send_json({"type": "pitch", "pitch_shift": value})
            self.assertEqual(session.receive_json()["code"], "INVALID_COMMAND")
        write.assert_not_awaited()

        read.return_value = (b"J", b'{"type":"pitch","pitch_shift":7}')
        command = {"type": "pitch", "pitch_shift": 7}
        session.send_json(command)
        self.assertEqual(session.receive_json(), command)
        write.assert_awaited_once_with(process.process.stdin, b"P", b"7")
        self.assertEqual(process.ready["pitch_shift"], 7)

        # A mismatched response must invalidate the worker instead of reporting success.
        session.send_json({"type": "pitch", "pitch_shift": 0})
        self.assertEqual(session.receive_json()["code"], "REALTIME_WORKER_FAILED")
        self.assertIsNone(process.ready)

    def test_negative_compensation_and_stop_publish_a_synchronized_pair(self):
        session = self.open_stream()
        session.send_json({"type": "record", "project_id": self.project, "compensation_ms": -10})
        self.assertEqual(session.receive_json()["type"], "recording")
        self.assertEqual(self.client.delete(self.base).status_code, 409)
        for _ in range(2):
            session.send_bytes(self.frame.tobytes())
            session.receive_bytes()
            self.assertEqual(session.receive_json()["type"], "metrics")
        session.send_json({"type": "stop"})
        event = session.receive_json()
        self.assertEqual(event["duration_ms"], 200)
        self.assertEqual(session.receive_json()["type"], "stopped")
        original = np.tile(self.frame, 2)
        np.testing.assert_array_equal(self.read_track(event["raw_artifact_id"]), original)
        np.testing.assert_array_equal(self.read_track(event["processed_artifact_id"]), np.pad(original[:-160] * 0.5, (160, 0)))

    def test_invalid_command_and_plugin_failure_do_not_break_stream_or_bypass(self):
        session = self.open_stream()
        for command, code in [
            ([], "INVALID_COMMAND"), ({"type": "effects", "effects": {"reverb": 2}}, "EFFECTS_FAILED"),
            ({"type": "effects", "effects": {"vst_id": "absent"}}, "EFFECTS_FAILED"),
            ({"type": "record", "project_id": "absent"}, "RECORD_FAILED"),
        ]:
            session.send_json(command)
            self.assertEqual(session.receive_json()["code"], code)
        session.send_json({"type": "effects", "effects": {"style": "robot", "delay": 0.3}})
        self.assertTrue(session.receive_json()["active"])
        session.send_bytes(self.frame.tobytes())
        self.assertNotEqual(session.receive_bytes(), (self.frame * 0.5).tobytes())
        self.assertIn("effects_ms", session.receive_json())
        session.send_json({"type": "bypass", "enabled": True})
        session.send_bytes(self.frame.tobytes())
        self.assertEqual(session.receive_bytes(), self.frame.tobytes())
        self.assertEqual(session.receive_json()["inference_ms"], 0)

    def test_disconnect_finalizes_recording_and_tune_reacts_to_overload(self):
        with self.client.websocket_connect(API + "/realtime/rvc") as session:
            session.send_json({"type": "start", "voice_model_id": "synthetic"})
            session.receive_json()
            session.send_json({"type": "record", "project_id": self.project, "compensation_ms": 10})
            session.receive_json()
            session.send_bytes(self.frame.tobytes())
            session.receive_bytes()
            session.receive_json()
        artifacts = self.db.list_artifacts(self.project)
        self.assertEqual([a["kind"] for a in artifacts], ["recording", "recording"])
        settings = {"latency_ms": 270, "inference_ms": 90, "dropped_blocks": 0, "block_ms": 200, "buffer_ms": 50}
        balanced = self.client.post(API + "/realtime/tune", json=settings).json()
        stressed = self.client.post(API + "/realtime/tune", json={**settings, "dropped_blocks": 5}).json()
        self.assertLess(balanced["block_ms"], 200)
        self.assertGreater(stressed["block_ms"], 200)
        self.assertGreater(stressed["buffer_ms"], balanced["buffer_ms"])
