"""Stateful mono effects for the float32 real-time transport."""
from __future__ import annotations

import numpy as np
from scipy import signal

from ..schemas.realtime import RealtimeEffects


class EffectsChain:
    def __init__(self, rate: int) -> None:
        self.rate = rate
        self.settings = RealtimeEffects()
        self.position = 0
        self.filters = {
            "low": signal.butter(2, 250, "lowpass", fs=rate, output="sos"),
            "high": signal.butter(2, min(3500, rate * 0.4), "highpass", fs=rate, output="sos"),
            "phone": signal.butter(3, [350, min(3200, rate * 0.4)], "bandpass", fs=rate, output="sos"),
            "level": signal.butter(1, 24, "lowpass", fs=rate, output="sos"),
        }
        self.states = {key: np.zeros((len(sos), 2)) for key, sos in self.filters.items()}
        self.history = np.zeros(round(rate * 0.44))

    def _filter(self, name: str, audio: np.ndarray) -> np.ndarray:
        result, self.states[name] = signal.sosfilt(self.filters[name], audio, zi=self.states[name])
        return result

    def process(self, payload: bytes) -> bytes:
        fx = self.settings
        data = np.frombuffer(payload, dtype="<f4").astype(np.float64)
        if fx.denoise or fx.compression:
            rms = np.sqrt(np.maximum(self._filter("level", data * data), 1e-12))
            data *= 1 - fx.denoise * np.clip(1 - rms / 0.012, 0, 1) ** 2
            data *= np.maximum(1, rms / 0.16) ** (-0.75 * fx.compression)
        if fx.low_db or fx.mid_db or fx.high_db:
            low, high = self._filter("low", data), self._filter("high", data)
            mid = data - low - high
            data = low * 10**(fx.low_db / 20) + mid * 10**(fx.mid_db / 20) + high * 10**(fx.high_db / 20)
        if fx.style == "phone":
            data = self._filter("phone", data)
        if fx.style in {"robot", "electronic"}:
            frequency = 80 if fx.style == "robot" else 16
            phase = (self.position + np.arange(len(data))) * (2 * np.pi * frequency / self.rate)
            if fx.style == "robot":
                data *= 0.25 + 0.95 * np.sin(phase)
            else:
                data = np.round(data * 96) / 96 * (0.78 + 0.22 * np.sign(np.sin(phase)))
        self.position += len(data)
        if fx.distortion:
            data = np.tanh(data * (1 + 8 * fx.distortion)) / (1 + 1.5 * fx.distortion)
        if fx.space or fx.reverb or fx.delay:
            past = np.concatenate([self.history, data])
            taps = (
                (0.012, fx.space * 0.34), (0.021, -fx.space * 0.22),
                (0.037, fx.reverb * 0.32), (0.053, -fx.reverb * 0.24),
                (0.089, fx.reverb * 0.18), (0.137, fx.reverb * 0.10),
                (0.22, fx.delay * 0.45), (0.44, fx.delay * 0.2),
            )
            for seconds, amount in taps:
                start = len(self.history) - round(self.rate * seconds)
                data += amount * past[start:start + len(data)]
            self.history[:] = past[-len(self.history):]
        else:
            self.history.fill(0)
        return np.clip(data, -1, 1).astype("<f4").tobytes()
