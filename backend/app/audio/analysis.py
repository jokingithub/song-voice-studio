from __future__ import annotations

import numpy as np
from scipy import fft, signal

from .studio import loudness, mono, pitch_track, quality


def _spectra(samples: np.ndarray, rate: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Bound the visualization size independently of recording length."""
    data = mono(samples)
    width = min(8192, max(256, round(0.05 * rate)))
    count = min(384, 1 + len(data) // max(1, width // 2))
    centers = np.linspace(0, len(data), count, endpoint=False, dtype=int)
    windows = np.lib.stride_tricks.sliding_window_view(np.pad(data, width // 2), width)[centers]
    taper = signal.windows.hann(width, sym=False)
    power = np.abs(fft.rfft(windows * taper, axis=1) * (2 / taper.sum())) ** 2
    return centers / rate, fft.rfftfreq(width, 1 / rate), power


def _features(frequencies: np.ndarray, power: np.ndarray) -> tuple[dict, np.ndarray]:
    # Use common frequency bands so recordings with different sample rates can be compared.
    bands = np.geomspace(60, 8000, 33)
    energy, _ = np.histogram(frequencies, bins=bands, weights=power)
    profile = np.sqrt(energy / max(energy.sum(), 1e-12))
    relative = power / max(power.sum(), 1e-12)
    centroid = (relative * frequencies).sum()
    high = power[(frequencies >= 3000) & (frequencies <= 8000)]
    flatness = 0.0
    if len(high) and high.mean() > 1e-12:
        flatness = float(np.exp(np.mean(np.log(np.maximum(high, 1e-15)))) / high.mean())
    values = {
        "brightness": round(float(np.clip(centroid / 4000, 0, 1)), 4),
        "thickness": round(float(relative[(frequencies >= 80) & (frequencies < 400)].sum()), 4),
        "breathiness": round(float(np.clip(flatness * np.sqrt(relative[frequencies >= 3000].sum()), 0, 1)), 4),
    }
    return values, profile


def analyze(samples: np.ndarray, rate: int, start_ms: int, comparison: tuple[np.ndarray, int] | None) -> dict:
    times, pitches = pitch_track(samples, rate)
    stats = quality(samples, rate, pitches)
    voiced = pitches[pitches > 0]
    centers, frequencies, powers = _spectra(samples, rate)
    average = powers.mean(axis=0)
    attributes, profile = _features(frequencies, average)
    pitch_shift = 0
    similarity = None
    if comparison:
        other, other_rate = comparison
        _, other_pitch = pitch_track(other, other_rate)
        other_voiced = other_pitch[other_pitch > 0]
        if min(len(voiced), len(other_voiced)) >= 40:
            _, other_freq, other_power = _spectra(other, other_rate)
            _, other_profile = _features(other_freq, other_power.mean(axis=0))
            similarity = round(float(np.clip(profile @ other_profile, 0, 1)), 4)
            interval = 12 * np.log2(np.median(other_voiced) / np.median(voiced))
            pitch_shift = int(np.clip(np.rint(interval), -12, 12))
        else:
            stats["reasons"].append("两段录音都需要至少 400 毫秒有效发声才能估计相似度")
    pitch = []
    stride = max(1, (len(times) + 5999) // 6000)
    for time, hz in zip(times[::stride], pitches[::stride]):
        midi = 69 + 12 * np.log2(hz / 440) if hz else None
        pitch.append({
            "time_ms": start_ms + round(float(time * 1000)), "hz": round(float(hz), 2) if hz else None,
            "midi": round(float(midi), 3) if hz else None,
            "cents": round(float((midi - round(midi)) * 100), 2) if hz else None,
        })
    # Retain local peaks when shrinking the heat map to 128 bands.
    bins = np.linspace(0, len(frequencies), min(128, len(frequencies)) + 1, dtype=int)
    heatmap = np.maximum.reduceat(powers, bins[:-1], axis=1)
    bands = (frequencies[bins[:-1]] + frequencies[bins[1:] - 1]) / 2
    level = loudness(samples, rate)
    return {
        **stats, **attributes, "similarity": similarity, "lufs": round(level, 2) if level is not None else None,
        "start_ms": start_ms, "end_ms": start_ms + round(len(samples) * 1000 / rate), "pitch": pitch,
        "min_hz": round(float(voiced.min()), 2) if len(voiced) else None,
        "max_hz": round(float(voiced.max()), 2) if len(voiced) else None,
        "range_hz": np.percentile(voiced, [10, 90]).round(2).tolist() if len(voiced) else [None, None],
        "spectrum": [
            {"hz": round(float(hz), 2), "db": round(float(db), 2)}
            for hz, db in zip(frequencies, 10 * np.log10(np.maximum(average, 1e-12)))
        ],
        "spectrogram": {
            "times_ms": (np.rint(centers * 1000).astype(int) + start_ms).tolist(),
            "frequencies_hz": bands.round(2).tolist(),
            "db": (10 * np.log10(np.maximum(heatmap.T, 1e-12))).round(1).tolist(),
        },
        "suggestions": {
            "pitch_shift": pitch_shift, "index_rate": 0.6 if stats["score"] >= 70 else 0.35,
            "protect": 0.3 if attributes["breathiness"] > 0.15 or stats["snr_db"] < 20 else 0.45,
        },
    }
