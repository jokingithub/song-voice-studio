from __future__ import annotations

import ctypes
import os
import re
from collections.abc import Callable
from ctypes import wintypes
from dataclasses import dataclass
from threading import Event


WM_HOTKEY = 0x0312
PM_REMOVE = 0x0001
MOD_NOREPEAT = 0x4000
PTT = 1
NEXT = 2
_ACTIONS = {"ptt": PTT, "next": NEXT}
# RegisterHotKey modifier flag and the corresponding virtual key for release detection.
_MODIFIERS = {"ALT": (0x01, 0x12), "CTRL": (0x02, 0x11), "SHIFT": (0x04, 0x10)}


class HotkeyError(RuntimeError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Hotkey:
    key: int
    modifiers: int


def _parse_hotkey(value: str) -> Hotkey:
    if not isinstance(value, str) or not value.isascii():
        raise ValueError("请输入快捷键，如 F8 或 Ctrl+F9")
    *modifiers, key = (part.strip().upper() for part in value.split("+"))
    if not re.fullmatch(r"[A-Z]|F(?:[1-9]|1[0-9]|2[0-4])", key):
        raise ValueError("快捷键主键仅支持 F1 至 F24 或 A 至 Z")
    if len(set(modifiers)) != len(modifiers) or any(part not in _MODIFIERS for part in modifiers):
        raise ValueError("修饰键仅支持 Ctrl、Alt 和 Shift，每个最多一次")
    virtual_key = ord(key) if len(key) == 1 else 0x70 + int(key[1:]) - 1
    return Hotkey(virtual_key, sum(_MODIFIERS[part][0] for part in modifiers))


def parse_hotkeys(config: object) -> dict[int, Hotkey]:
    if not isinstance(config, dict) or not config or not config.keys() <= _ACTIONS.keys():
        raise ValueError("请配置按住变声（ptt）或切换音色（next）的快捷键")
    bindings = {_ACTIONS[name]: _parse_hotkey(value) for name, value in config.items()}
    if len(set(bindings.values())) != len(bindings):
        raise ValueError("按住变声和切换音色不能使用相同的快捷键")
    return bindings


def _load_user32():
    if os.name != "nt":
        raise HotkeyError("HOTKEYS_UNAVAILABLE", "全局快捷键目前仅支持 Windows")
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.RegisterHotKey.argtypes = (wintypes.HWND, ctypes.c_int, wintypes.UINT, wintypes.UINT)
    user32.RegisterHotKey.restype = wintypes.BOOL
    user32.UnregisterHotKey.argtypes = (wintypes.HWND, ctypes.c_int)
    user32.UnregisterHotKey.restype = wintypes.BOOL
    user32.PeekMessageW.argtypes = (
        ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT, wintypes.UINT,
    )
    user32.PeekMessageW.restype = wintypes.BOOL
    user32.GetAsyncKeyState.argtypes = (ctypes.c_int,)
    user32.GetAsyncKeyState.restype = wintypes.SHORT
    return user32


def _held(user32, hotkey: Hotkey) -> bool:
    # Only query keys in the exact combination that already fired WM_HOTKEY.
    if not user32.GetAsyncKeyState(hotkey.key) & 0x8000:
        return False
    return all(
        user32.GetAsyncKeyState(key) & 0x8000
        for flag, key in _MODIFIERS.values() if hotkey.modifiers & flag
    )


def watch_hotkeys(bindings: dict[int, Hotkey], stop: Event, emit: Callable[[dict], None]) -> None:
    """Own registrations, message dispatch, and teardown on the same dedicated Windows thread."""
    user32 = _load_user32()
    registered = []
    try:
        for action, binding in bindings.items():
            if not user32.RegisterHotKey(None, action, binding.modifiers | MOD_NOREPEAT, binding.key):
                label = "按住变声" if action == PTT else "切换音色"
                raise HotkeyError("HOTKEY_CONFLICT", f"{label}快捷键已被占用或由系统保留，请更换组合键")
            registered.append(action)
        emit({"type": "ready"})

        held = set()
        message = wintypes.MSG()
        while not stop.is_set():
            while user32.PeekMessageW(ctypes.byref(message), None, WM_HOTKEY, WM_HOTKEY, PM_REMOVE):
                action = message.wParam
                if action in bindings and action not in held:
                    held.add(action)
                    emit({"type": "ptt", "pressed": True} if action == PTT else {"type": "next"})
            for action in tuple(held):
                if not _held(user32, bindings[action]):
                    held.remove(action)
                    if action == PTT:
                        emit({"type": "ptt", "pressed": False})
            stop.wait(0.01)
    finally:
        for action in reversed(registered):
            user32.UnregisterHotKey(None, action)
