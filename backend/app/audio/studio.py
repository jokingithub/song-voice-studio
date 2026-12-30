"""Sample-aligned audio input, pitch, level measurements and dataset preparation."""
from __future__ import annotations

import os
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import fft, ndimage, signal

from ..jobs.inference_process import cancel_event, run_inference
from .mixer import AudioMixer
from .splice import _tempo_executable


def check_cancelled() -> None:
    event = cancel_event.get()
    if event and event.is_set():
        raise InterruptedError("任务已取消")


def read_audio(path: Path, start_ms: int = 0, end_ms: int | None = None) -> tuple[np.ndarray, int]:
    try:
        source = sf.SoundFile(path)
    except (RuntimeError, OSError):
        with tempfile.TemporaryDirectory() as folder:
            decoded = Path(folder) / "decoded.wav"
            result = run_inference([
                _tempo_executable(), "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
                "-i", str(path.resolve()), "-map", "0:a:0", "-c:a", "pcm_f32le", str(decoded),
            ], cwd=decoded.parent, env=os.environ.copy())
            if result.returncode:
                raise ValueError("无法解码音频，请检查素材是否完整")
            with sf.SoundFile(decoded) as audio:
                return _read_range(audio, start_ms, end_ms)
    with source:
        return _read_range(source, start_ms, end_ms)


def _read_range(audio: sf.SoundFile, start_ms: int, end_ms: int | None) -> tuple[np.ndarray, int]:
    rate = audio.samplerate
    duration = round(audio.frames * 1000 / rate)
    end = duration if end_ms is None else end_ms
    if not 0 <= start_ms < end <= duration:
        raise ValueError(f"选段超出素材范围，时长 {duration} 毫秒")
    first = round(start_ms * rate / 1000)
    last = audio.frames if end == duration else round(end * rate / 1000)
    audio.seek(first)
    samples = audio.read(last - first, dtype="float32", always_2d=True)
    if not samples.size or not np.isfinite(samples).all():
        raise ValueError("音频为空或含无效采样")
    return samples, rate


def mono(samples: np.ndarray) -> np.ndarray:
    return samples if samples.ndim == 1 else samples.mean(axis=1)


def pitch_track(samples: np.ndarray, rate: int) -> tuple[np.ndarray, np.ndarray]:
    """McLeod normalized autocorrelation in 60 ms windows, with sub-sample peak interpolation."""
    analysis_rate = min(rate, 12000)
    audio = mono(samples).astype(np.float32, copy=False)
    if rate != analysis_rate:
        audio = signal.resample_poly(audio, analysis_rate, rate)
    hop = max(1, round(analysis_rate * 0.01))
    width = 6 * hop
    times = np.arange(0, len(audio), hop) / analysis_rate
    pitches = np.zeros(len(times))
    if len(audio) < width // 2:
        return times, pitches
    framed = np.lib.stride_tricks.sliding_window_view(np.pad(audio, width // 2), width)[::hop][:len(times)]
    min_lag = max(2, int(analysis_rate / 1200))
    max_lag = min(width - 2, round(analysis_rate / 55))
    if min_lag >= max_lag:
        return times, pitches
    lags = np.arange(max_lag + 2)
    for offset in range(0, len(framed), 512):
        check_cancelled()
        data = framed[offset:offset + 512]
        data = data - data.mean(axis=1, keepdims=True)
        energy = np.pad(np.cumsum(data * data, axis=1), ((0, 0), (1, 0)))
        spectrum = fft.rfft(data, n=2 * width)
        corr = fft.irfft(spectrum.real ** 2 + spectrum.imag ** 2, n=2 * width)[:, lags]
        norm = energy[:, width - lags] + energy[:, -1:] - energy[:, lags]
        strength = 2 * corr / np.maximum(norm, 1e-10)
        peaks = (strength[:, 1:-1] > strength[:, :-2]) & (strength[:, 1:-1] >= strength[:, 2:])
        peaks[:, :min_lag - 1] = False
        values = np.where(peaks, strength[:, 1:-1], 0)
        best = values.max(axis=1)
        voiced = (best >= 0.68) & (energy[:, -1] > width * 1e-6)
        indices = np.flatnonzero(voiced)
        lag = 1 + (values[indices] >= 0.9 * best[indices, None]).argmax(axis=1)
        left, center, right = (strength[indices, lag + delta] for delta in (-1, 0, 1))
        correction = 0.5 * (right - left) / np.maximum(2 * center - left - right, 1e-9)
        frequency = analysis_rate / (lag + correction)
        pitches[offset + indices] = np.where((frequency >= 55) & (frequency <= 1200), frequency, 0)
    return times, pitches


def loudness(samples: np.ndarray, rate: int) -> float | None:
    """BS.1770 K weighting, 400 ms blocks and absolute/relative gating. LFE is excluded."""
    if rate < 8000:
        return loudness(signal.resample_poly(samples, 8000, rate, axis=0), 8000)
    audio = samples[:, None] if samples.ndim == 1 else samples
    if audio.shape[1] >= 6:
        audio = np.delete(audio, 3, axis=1)
    shelf = np.tan(np.pi * 1681.974451 / rate)
    gain = 10 ** (3.999844 / 20)
    mid = gain ** 0.499667 * shelf / 0.707175
    num = [gain + mid + shelf**2, 2 * (shelf**2 - gain), gain - mid + shelf**2]
    den = [1 + shelf / 0.707175 + shelf**2, 2 * (shelf**2 - 1), 1 - shelf / 0.707175 + shelf**2]
    high = np.tan(np.pi * 38.135471 / rate)
    high_den = np.array([1 + high / 0.500327 + high**2, 2 * (high**2 - 1), 1 - high / 0.500327 + high**2])
    power = np.zeros(len(audio))
    for index, channel in enumerate(audio.T):
        filtered = signal.lfilter(num, den, channel)
        filtered = signal.lfilter([1, -2, 1], high_den / high_den[0], filtered)
        power += filtered**2 * (1.41 if index >= 3 else 1.0)
    width = min(len(audio), round(0.4 * rate))
    starts = np.arange(0, len(audio) - width + 1, round(rate * 0.1))
    cumulative = np.r_[0.0, np.cumsum(power)]
    energies = (cumulative[starts + width] - cumulative[starts]) / width
    energies = energies[energies >= 10 ** ((-70 + 0.691) / 10)]
    if not len(energies):
        return None
    gated = energies[energies >= energies.mean() / 10]
    return float(-0.691 + 10 * np.log10(gated.mean()))


def frame_levels(samples: np.ndarray, size: int) -> np.ndarray:
    power = samples ** 2
    if power.ndim == 2:
        power = power.mean(axis=1)
    starts = np.arange(0, len(power), size)
    levels = np.add.reduceat(power, starts) / np.minimum(size, len(power) - starts)
    return 10 * np.log10(np.maximum(levels, 1e-12))


def quality(samples: np.ndarray, rate: int, pitches: np.ndarray | None = None) -> dict:
    if pitches is None:
        _, pitches = pitch_track(samples, rate)
    voiced = float(np.count_nonzero(pitches) / len(pitches))
    levels = frame_levels(samples, max(1, round(rate * 0.04)))
    noise, upper = np.percentile(levels, [10, 95])
    active = levels[levels > max(-65, upper - 30)]
    peak = float(np.max(np.abs(samples)))
    snr = max(0.0, float(np.median(active) - noise)) if len(active) else 0.0
    score = 100
    reasons = []
    if len(samples) < 3 * rate:
        score -= 15
        reasons.append("素材短于 3 秒，建议补充连续语音")
    if voiced < 0.15 or voiced * len(samples) < 0.4 * rate:
        score -= 45
        reasons.append("有效人声不足，请选择清晰的发声片段")
    if peak < 0.035:
        score -= 20
        reasons.append("录音电平偏低，建议靠近麦克风")
    if np.mean(np.abs(samples) >= 0.999) > 0.0001:
        score -= 25
        reasons.append("存在削波，请降低输入增益")
    if noise > -50 and snr < 20:
        score -= 15
        reasons.append("缺少安静间隙或底噪偏高，建议保留一段环境声再测量")
    return {
        "score": max(0, score), "reasons": reasons, "voiced_ratio": round(voiced, 4),
        "peak_db": round(float(20 * np.log10(max(peak, 1e-6))), 2),
        "noise_db": round(float(noise), 2), "snr_db": round(snr, 2),
        "dynamic_db": round(float(upper - noise), 2),
    }


def slice_ranges(samples: np.ndarray, rate: int, options: dict) -> list[tuple[int, int]]:
    """Merge nearby voiced spans and split long takes, preserving frame positions."""
    def frames(key: str, default: int) -> int:
        return round(rate * options.get(key, default) / 1000)

    gap = frames("min_silence_ms", 300)
    minimum = frames("min_clip_ms", 250)
    maximum = frames("max_clip_ms", 30000)
    padding = min(gap // 2, frames("padding_ms", 50))
    if not 0 < minimum <= maximum:
        raise ValueError("切片时长范围无效")
    step = max(1, round(rate * 0.01))
    active = frame_levels(samples, step) > options.get("threshold_db", -40)
    edges = np.flatnonzero(np.diff(np.r_[False, active, False])) * step
    spans = []
    for start, end in edges.reshape(-1, 2).tolist():
        if spans and start - spans[-1][1] < gap:
            spans[-1] = (spans[-1][0], end)
        else:
            spans.append((start, end))
    ranges = []
    for start, end in spans:
        start = max(0, start - padding)
        end = min(len(samples), end + padding)
        if end - start < minimum:
            continue
        # Preserve the full take when feasible. For incompatible bounds trim only
        # the short tail instead of discarding every would-be clip in the take.
        count = min((end - start + maximum - 1) // maximum, (end - start) // minimum)
        end = min(end, start + count * maximum)
        bounds = np.linspace(start, end, count + 1, dtype=int).tolist()
        ranges.extend(zip(bounds, bounds[1:]))
    return ranges


def suppress_noise(block: np.ndarray, rate: int, *, denoise: bool, dereverb: bool) -> None:
    """Apply the separator's stationary noise and late-reflection masks in place."""
    window = min(2048, len(block))
    if window < 8:
        return
    hop = window // 4
    for channel in block.T:
        _, _, spectrum = signal.stft(channel, nperseg=window, noverlap=window - hop)
        power = np.abs(spectrum) ** 2
        residual = np.zeros_like(power)
        if denoise:
            residual += np.quantile(power, 0.12, axis=1, keepdims=True)
        if dereverb:
            delay = max(1, round(0.05 * rate / hop))
            decay = np.exp(-hop / (rate * 0.12))
            tail = signal.lfilter([1 - decay], [1, -decay], power, axis=1)
            residual[:, delay:] += 0.18 * tail[:, :-delay]
        gain = np.sqrt(np.clip(1 - residual / (power + 1e-12), 0.16, 1.0))
        _, filtered = signal.istft(spectrum * gain, nperseg=window, noverlap=window - hop)
        channel[:] = filtered[:len(channel)]


def match_loudness(samples: np.ndarray, rate: int, target: float | None) -> np.ndarray:
    if target is None:
        return samples
    level = loudness(samples, rate)
    if level is None:
        return samples
    result = samples
    for _ in range(4):
        result = result * 10 ** ((target - level) / 20)
        if np.max(np.abs(result)) <= 0.99:
            break
        # A shared look-ahead limiter keeps short peaks from dictating the level of the whole take.
        peaks = np.abs(result) if result.ndim == 1 else np.max(np.abs(result), axis=1)
        window = max(1, round(0.006 * rate))
        envelope = ndimage.maximum_filter1d(peaks, size=window * 2 + 1)
        attenuation = ndimage.uniform_filter1d(0.99 / np.maximum(envelope, 0.99), size=window)
        result *= attenuation if result.ndim == 1 else attenuation[:, None]
        level = loudness(result, rate)
        if level is None or abs(target - level) < 0.05:
            break
    return result


def restore(samples: np.ndarray, rate: int, options: dict) -> tuple[np.ndarray, int]:
    audio = (samples[:, None] if samples.ndim == 1 else samples).astype(np.float32, copy=True)
    if hum := options.get("hum_hz"):
        for frequency in range(hum, min(hum * 5, rate // 2), hum):
            notch = signal.tf2sos(*signal.iirnotch(frequency, 30, fs=rate))
            audio = AudioMixer._sos_filter(audio, notch, zero_phase=True)
    denoise, dereverb = options.get("denoise", True), options.get("dereverb", False)
    if denoise or dereverb:
        clean = np.empty_like(audio)
        for start in range(0, len(audio), rate * 10):
            check_cancelled()
            offset = max(0, start - rate)
            block = audio[offset:start + 11 * rate].copy()
            suppress_noise(block, rate, denoise=denoise, dereverb=dereverb)
            clean[start:start + 10 * rate] = block[start - offset:start - offset + 10 * rate]
        audio = clean
    if options.get("deplosive"):
        lowpass = signal.butter(3, min(140, rate * 0.3), fs=rate, output="sos")
        low = AudioMixer._sos_filter(audio, lowpass, zero_phase=True)
        size = max(1, round(0.02 * rate))
        low_rms = AudioMixer._block_rms(low, size)
        rest_rms = AudioMixer._block_rms(audio - low, size)
        amount = np.clip((low_rms - 2 * rest_rms) / (low_rms + 0.005), 0, 0.9)
        amount = AudioMixer._smooth_blocks(amount, size / rate, attack_seconds=0.004, release_seconds=0.06)
        audio -= low * AudioMixer._expand_blocks(amount, len(audio), size)[:, None]
    if options.get("deess"):
        audio = AudioMixer._de_ess(audio, rate)
    if options.get("enhance"):
        audio = AudioMixer._add_clarity(AudioMixer._compress_voice(audio, rate), rate, 1.0)
    if options.get("super_resolution"):
        from ..engines.separator.studio import voicefixer

        audio, rate = voicefixer(audio, rate)
    audio = match_loudness(audio, rate, options.get("target_lufs"))
    return (audio[:, 0] if samples.ndim == 1 else audio), rate
