from __future__ import annotations

from threading import Event

import numpy as np
from scipy import fft

from ..schemas.timeline import Tuning
from .mixer import AudioMixer
from .studio import pitch_track


_SCALES = {
    "chromatic": tuple(range(12)),
    "major": (0, 2, 4, 5, 7, 9, 11),
    "minor": (0, 2, 3, 5, 7, 8, 10),
}


def _pitch_correction(samples: np.ndarray, rate: int, tuning: Tuning) -> tuple[np.ndarray, np.ndarray]:
    times, f0 = pitch_track(samples.mean(axis=1, dtype=np.float32), rate)
    voiced = np.isfinite(f0) & (f0 > 0)
    correction = np.zeros(len(times))
    if not voiced.any():
        return times, correction

    midi = 69 + 12 * np.log2(f0[voiced] / 440)
    if tuning.target_midi is not None:
        target = np.full(len(midi), tuning.target_midi, dtype=float)
    else:
        notes = np.arange(128, dtype=float)
        notes = notes[np.isin((notes - tuning.root) % 12, _SCALES[tuning.scale])]
        midpoints = (notes[:-1] + notes[1:]) / 2
        target = notes[np.searchsorted(midpoints, midi)]

    if tuning.curve:
        anchors = [point.time_ms for point in tuning.curve]
        pitches = [point.midi for point in tuning.curve]
        local_ms = times[voiced] * 1000
        within = (local_ms >= anchors[0]) & (local_ms <= anchors[-1])
        if len(anchors) == 1:
            within[np.argmin(np.abs(local_ms - anchors[0]))] = True
        target[within] = np.interp(local_ms[within], anchors, pitches)
    correction[voiced] = (target - midi) * tuning.strength
    return times, correction


def _shift_spectrum(
    spectrum: np.ndarray, previous: np.ndarray, phase: np.ndarray, advance: np.ndarray, ratio: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Move each spectral peak together with its neighboring bins and both channels."""
    power = np.sum(np.abs(spectrum) ** 2, axis=1)
    peaks = np.flatnonzero((power[1:-1] > power[:-2]) & (power[1:-1] >= power[2:])) + 1
    if not peaks.size or ratio == 1:
        return spectrum, np.zeros_like(phase)

    # Remove the expected phase advance to estimate each peak's sub-bin frequency.
    cross = np.sum(spectrum[peaks] * previous[peaks].conj(), axis=1)
    true_advance = advance[peaks] + np.angle(cross * np.exp(-1j * advance[peaks]))
    extra = (ratio - 1) * true_advance
    offsets = np.rint(extra / advance[1]).astype(int)
    bins = np.arange(len(spectrum))
    region = np.searchsorted((peaks[:-1] + peaks[1:]) // 2, bins)
    shifted_bins = bins + offsets[region]
    # Carry the phase of the preceding peak region even as a note moves across bins.
    phase = ((phase[peaks] + extra) % (2 * np.pi))[region]
    rotation = np.exp(1j * (phase - np.pi * offsets[region]))
    valid = (shifted_bins >= 0) & (shifted_bins < len(spectrum))
    shifted = np.zeros_like(spectrum)
    np.add.at(shifted, shifted_bins[valid], spectrum[valid] * rotation[valid, None])
    return shifted, phase


def tune_audio(
    samples: np.ndarray, rate: int, pitch_shift: float, tuning: Tuning | None, cancel: Event | None = None,
) -> np.ndarray:
    """Phase-locked, duration-preserving transposition with a variable correction curve."""
    times = corrections = np.array([0.0])
    if tuning and tuning.strength:
        times, corrections = _pitch_correction(samples, rate, tuning)
    if not pitch_shift and not np.any(corrections):
        return samples

    size = 1 << round(np.log2(rate * 0.08))
    hop = size // 8
    window = np.hanning(size).astype(np.float32)[:, None]
    padded = np.pad(samples, ((size // 2, size), (0, 0)))
    output = np.zeros_like(padded)
    weights = np.zeros((len(padded), 1), dtype=np.float32)
    phase = np.zeros(size // 2 + 1)
    advance = np.arange(len(phase)) * (2 * np.pi * hop / size)
    previous = np.zeros((len(phase), samples.shape[1]), dtype=np.complex64)
    positions = np.arange(0, len(samples) + size // 2, hop)
    shifts = np.full(len(positions), pitch_shift, dtype=float)
    if len(times):
        shifts += np.interp(positions / rate, times, corrections)
    for start, ratio in zip(positions, np.exp2(shifts / 12)):
        if cancel and cancel.is_set():
            raise InterruptedError("任务已取消")
        region = slice(start, start + size)
        spectrum = fft.rfft(padded[region] * window, axis=0)
        shifted, phase = _shift_spectrum(spectrum, previous, phase, advance, ratio)
        output[region] += fft.irfft(shifted, axis=0) * window
        weights[region] += window ** 2
        previous = spectrum

    region = slice(size // 2, size // 2 + len(samples))
    result = output[region] / weights[region]
    result *= AudioMixer._bounded_rms_scale(AudioMixer._rms(result), target=AudioMixer._rms(samples))
    return result
