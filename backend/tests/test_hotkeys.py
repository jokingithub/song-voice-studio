from __future__ import annotations

import os
import queue
import threading
import unittest
from unittest.mock import patch

from test_backend import BackendTestCase


HOTKEYS = "/api/v1/realtime/hotkeys"


class SimulatedUser32:
    """Inject only configured WM_HOTKEY messages, without sending physical key events."""

    def __init__(self):
        self.registered = {}
        self.blocked = None
        self.messages = queue.SimpleQueue()
        self.down = set()
        self.queried = set()
        self.owners = set()

    def RegisterHotKey(self, window, action, flags, key):
        self.owners.add(threading.get_ident())
        if self.blocked == action or action in self.registered:
            return False
        self.registered[action] = (flags, key)
        return True

    def UnregisterHotKey(self, window, action):
        self.owners.add(threading.get_ident())
        del self.registered[action]
        return True

    def PeekMessageW(self, message, window, first, last, flags):
        self.owners.add(threading.get_ident())
        if (first, last, flags) != (0x0312, 0x0312, 1):
            raise AssertionError("Only registered hotkey messages should be consumed")
        try:
            message._obj.wParam = self.messages.get_nowait()
        except queue.Empty:
            return False
        return True

    def GetAsyncKeyState(self, key):
        self.queried.add(key)
        return 0x8000 if key in self.down else 0


class HotkeyTests(BackendTestCase):
    def test_config_is_explicit_and_rejects_duplicates_or_unsupported_keys(self):
        from app.core import hotkeys

        for name, code in (("F1", 0x70), ("f24", 0x87), ("a", 65), ("Z", 90)):
            self.assertEqual(hotkeys.parse_hotkeys({"next": name}), {hotkeys.NEXT: hotkeys.Hotkey(code, 0)})
        with patch.object(hotkeys, "_load_user32") as load:
            for config in (
                {}, [], {"extra": "F8"}, {"next": None}, {"ptt": "F0"}, {"ptt": "F25"},
                {"next": "Win+F4"}, {"next": "Ctrl+Ctrl+A"}, {"ptt": "Ctrl+1"},
                {"ptt": "Ctrl+Alt+g", "next": "alt + ctrl + G"},
            ):
                with self.subTest(config=config), self.client.websocket_connect(HOTKEYS) as session:
                    session.send_json(config)
                    self.assertEqual(session.receive_json()["code"], "HOTKEY_CONFIG_INVALID")
            with self.client.websocket_connect(HOTKEYS) as session:
                session.send_bytes(b"invalid")
                self.assertEqual(session.receive_json()["code"], "HOTKEY_CONFIG_INVALID")
            load.assert_not_called()

    def test_ptt_modifier_release_short_tap_repeat_and_next(self):
        from app.core import hotkeys

        native = SimulatedUser32()
        with patch.object(hotkeys, "_load_user32", return_value=native):
            with self.client.websocket_connect(HOTKEYS) as session:
                session.send_json({"ptt": "Ctrl + Shift + F8", "next": "Alt+A"})
                self.assertEqual(session.receive_json(), {"type": "ready"})
                self.assertEqual(native.registered, {hotkeys.PTT: (0x4006, 0x77), hotkeys.NEXT: (0x4001, 65)})
                self.assertEqual(native.queried, set())
                native.down = {0x77, 0x10, 0x11, 0x12, 65}
                for action in (hotkeys.PTT, hotkeys.PTT, hotkeys.NEXT, hotkeys.NEXT):
                    native.messages.put(action)
                self.assertEqual(session.receive_json(), {"type": "ptt", "pressed": True})
                self.assertEqual(session.receive_json(), {"type": "next"})
                native.down = {0x77, 0x10, 0x12, 65}  # Release Ctrl first.
                self.assertEqual(session.receive_json(), {"type": "ptt", "pressed": False})
                native.down = set()
                native.messages.put(hotkeys.PTT)
                self.assertEqual(session.receive_json(), {"type": "ptt", "pressed": True})
                self.assertEqual(session.receive_json(), {"type": "ptt", "pressed": False})
        self.assertTrue(native.queried <= {0x77, 0x10, 0x11, 0x12, 65})
        self.assertEqual(native.registered, {})
        self.assertEqual(len(native.owners), 1)

    def test_partial_conflict_rolls_back_and_disconnect_releases_held_key(self):
        from app.core import hotkeys

        native = SimulatedUser32()
        native.blocked = hotkeys.NEXT
        config = {"ptt": "F8", "next": "Ctrl+F9"}
        with patch.object(hotkeys, "_load_user32", return_value=native):
            with self.client.websocket_connect(HOTKEYS) as session:
                session.send_json(config)
                self.assertEqual(session.receive_json()["code"], "HOTKEY_CONFLICT")
                self.assertEqual(native.registered, {})
            native.blocked = None
            for _ in range(2):
                with self.client.websocket_connect(HOTKEYS) as session:
                    session.send_json(config)
                    self.assertEqual(session.receive_json(), {"type": "ready"})
                    native.down = {0x77}
                    native.messages.put(hotkeys.PTT)
                    self.assertEqual(session.receive_json(), {"type": "ptt", "pressed": True})
                self.assertEqual(native.registered, {})

    def test_unavailable_platform_reports_an_error_without_starting_a_session(self):
        from app.core import hotkeys

        with patch.object(hotkeys, "os") as platform:
            platform.name = "posix"
            with self.client.websocket_connect(HOTKEYS) as session:
                session.send_json({"ptt": "F8"})
                self.assertEqual(session.receive_json()["code"], "HOTKEYS_UNAVAILABLE")

    @unittest.skipUnless(os.name == "nt", "Requires Windows global hotkey registration")
    def test_windows_register_conflict_disconnect_then_reregister(self):
        config = {"ptt": "Ctrl+Alt+Shift+F24", "next": "Ctrl+Alt+Shift+F23"}
        with self.client.websocket_connect(HOTKEYS) as active:
            active.send_json(config)
            initial = active.receive_json()
            if initial.get("code") == "HOTKEY_CONFLICT":
                self.skipTest("Test shortcuts are already in use on this Windows desktop")
            self.assertEqual(initial, {"type": "ready"})
            with self.client.websocket_connect(HOTKEYS) as second:
                second.send_json(config)
                self.assertEqual(second.receive_json()["code"], "HOTKEY_CONFLICT")
        with self.client.websocket_connect(HOTKEYS) as reconnected:
            reconnected.send_json(config)
            self.assertEqual(reconnected.receive_json(), {"type": "ready"})
