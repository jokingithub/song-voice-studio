from __future__ import annotations

import math
import shutil
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal


class AudioMixerUnavailable(RuntimeError):
    pass


MIX_PRESETS: dict[str, dict[str, float | bool]] = {
    "standard": {
        "auto_balance": False,
        "music_ducking": False,
        "ducking_db": 0.0,
        "clarity": 0.0,
        "naturalness": 0.0,
    },
    "natural": {
        "auto_balance": True,
        "music_ducking": True,
        "ducking_db": 2.5,
        "clarity": 0.25,
        "naturalness": 0.65,
    },
    "clear": {
        "auto_balance": True,
        "music_ducking": True,
        "ducking_db": 3.5,
        "clarity": 0.35,
        "naturalness": 0.45,
    },
    "soft": {
        "auto_balance": True,
        "music_ducking": True,
        "ducking_db": 1.8,
        "clarity": 0.15,
        "naturalness": 0.8,
    },
}

MIX_BALANCE_TARGETS: dict[str, tuple[float, float]] = {
    "standard": (0.12, 0.09),
    "natural": (0.10, 0.11),
    "clear": (0.105, 0.10),
    "soft": (0.09, 0.12),
}


class AudioMixer:
    @classmethod
    def transpose_instrumental(cls, source: Path, semitones: int, destination: Path) -> Path:
        """Render from the separated stem, preserving its sample count and stereo image."""
        if not semitones:
            return source
        if destination.is_file():
            return destination
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            raise AudioMixerUnavailable("伴奏移调需要 FFmpeg，请安装后重试或使用原调")
        info = sf.info(source)
        ratio = 2 ** (semitones / 12)
        rate = round(info.samplerate * ratio)
        tempo = math.sqrt(info.samplerate / rate)
        filters = [
            f"rubberband=pitch={ratio}:pitchq=quality:channels=together",
            # Some bundled FFmpeg builds omit librubberband.
            f"asetrate={rate},aresample={info.samplerate},atempo={tempo},atempo={tempo}",
        ]
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=destination.parent) as temp_dir:
            rendered = Path(temp_dir) / "instrumental.wav"
            for effect in filters:
                result = subprocess.run(
                    [
                        ffmpeg, "-nostdin", "-v", "error", "-y", "-i", str(source),
                        "-af", f"{effect},apad=whole_len={info.frames},atrim=end_sample={info.frames}",
                        "-c:a", "pcm_f32le", str(rendered),
                    ],
                    capture_output=True, text=True, errors="replace",
                )
                if result.returncode == 0:
                    # Pitch processing can change backing level by several dB.
                    # Restore it before applying the user's mix gains.
                    target = cls._rms(cls._read(source)[0])
                    shifted, sample_rate = cls._read(rendered)
                    shifted *= cls._bounded_rms_scale(cls._rms(shifted), target=target)
                    sf.write(rendered, shifted, sample_rate, subtype="FLOAT")
                    if not destination.is_file():
                        rendered.replace(destination)
                    return destination
                if "rubberband" not in result.stderr.lower():
                    break
            raise AudioMixerUnavailable(f"伴奏移调失败：{result.stderr[-400:]}")

    def mix(
        self,
        vocal_path: Path,
        instrumental_path: Path,
        output_dir: Path,
        *,
        vocal_gain_db: float,
        instrumental_gain_db: float,
        fade_in_ms: int,
        fade_out_ms: int,
        auto_loudness: bool,
        output_format: str,
        sample_rate: int,
        preset: str = "standard",
        auto_balance: bool | None = None,
        music_ducking: bool | None = None,
        ducking_db: float | None = None,
        clarity: float | None = None,
        naturalness: float | None = None,
        start_ms: int = 0,
        end_ms: int | None = None,
        original_vocal_path: Path | None = None,
    ) -> Path:
        vocal, vocal_rate = self._read(vocal_path, start_ms, end_ms)
        instrumental, instrumental_rate = self._read(instrumental_path, start_ms, end_ms)
        instrumental = self._prepare(instrumental, instrumental_rate, sample_rate)
        target_frames = len(instrumental)
        drift = abs(target_frames - round(len(vocal) * sample_rate / vocal_rate))
        # RVC can lose a few frames at each chunk boundary. Correct only small
        # full-song drift, leaving deliberately different-length tracks alone.
        if original_vocal_path and not start_ms and end_ms is None and 1 < drift <= min(
            0.001 * target_frames, 0.12 * sample_rate
        ):
            ratio = Fraction(target_frames, len(vocal)).limit_denominator(16000)
            vocal = signal.resample_poly(vocal, ratio.numerator, ratio.denominator, axis=0)
            vocal = self._pad(vocal, target_frames)
        else:
            vocal = self._prepare(vocal, vocal_rate, sample_rate)
        channels = max(vocal.shape[1], instrumental.shape[1])
        vocal = self._to_channels(vocal, channels)
        instrumental = self._to_channels(instrumental, channels)

        options = self._resolve_options(
            preset,
            auto_balance=auto_balance,
            music_ducking=music_ducking,
            ducking_db=ducking_db,
            clarity=clarity,
            naturalness=naturalness,
        )
        if preset != "standard" or any(
            value not in (None, False, 0, 0.0)
            for value in (auto_balance, music_ducking, clarity, naturalness)
        ):
            vocal = self._prepare_vocal(
                vocal,
                sample_rate,
                clarity=float(options["clarity"]),
                naturalness=float(options["naturalness"]),
            )
        if original_vocal_path is not None:
            original, _ = self._read(original_vocal_path, start_ms, end_ms)
            target = self._rms(original)
            if target > 1e-5:
                vocal *= self._bounded_rms_scale(self._rms(vocal), target=target)
        elif options["auto_balance"]:
            vocal_target, instrumental_target = MIX_BALANCE_TARGETS.get(preset, MIX_BALANCE_TARGETS["natural"])
            vocal, instrumental = self._auto_balance(
                vocal,
                instrumental,
                vocal_target=vocal_target,
                instrumental_target=instrumental_target,
            )

        frame_count = max(vocal.shape[0], instrumental.shape[0])
        vocal = self._pad(vocal, frame_count)
        instrumental = self._pad(instrumental, frame_count)

        vocal = vocal * self._gain(vocal_gain_db)
        instrumental = instrumental * self._gain(instrumental_gain_db)
        if options["music_ducking"] and options["ducking_db"] > 0:
            instrumental = self._duck_music(
                vocal,
                instrumental,
                sample_rate,
                float(options["ducking_db"]),
            )
        mixed = vocal + instrumental
        mixed = self._apply_fades(mixed, sample_rate, fade_in_ms, fade_out_ms)

        if auto_loudness:
            mixed = self._normalize(mixed, target_peak=0.8912509)
        else:
            mixed = self._normalize(mixed, target_peak=1.0)

        output_dir.mkdir(parents=True, exist_ok=True)
        wav_path = output_dir / "mix.wav"
        sf.write(wav_path, mixed, sample_rate, subtype="PCM_16")
        if output_format == "wav":
            return wav_path
        if output_format != "mp3":
            raise ValueError(f"Unsupported mix format: {output_format}")
        return self._encode_mp3(wav_path)

    @staticmethod
    def _read(path: Path, start_ms: int = 0, end_ms: int | None = None) -> tuple[np.ndarray, int]:
        try:
            with sf.SoundFile(path) as source:
                sample_rate = source.samplerate
                start = max(0, round(start_ms * sample_rate / 1000))
                stop = source.frames if end_ms is None else min(source.frames, round(end_ms * sample_rate / 1000))
                if start >= stop:
                    raise ValueError(f"试听片段超出音频范围：{path.name}")
                if start:
                    source.seek(start)
                audio = source.read(stop - start, always_2d=True, dtype="float32")
        except (OSError, RuntimeError) as exc:
            raise AudioMixerUnavailable(f"Cannot read audio artifact: {path}") from exc
        if audio.size == 0:
            raise ValueError(f"Audio artifact is empty: {path}")
        return audio, int(sample_rate)

    @classmethod
    def _prepare(cls, audio: np.ndarray, source_rate: int, target_rate: int) -> np.ndarray:
        if source_rate == target_rate:
            return audio
        target_frames = max(1, round(audio.shape[0] * target_rate / source_rate))
        divisor = math.gcd(source_rate, target_rate)
        resampled = signal.resample_poly(audio, target_rate // divisor, source_rate // divisor, axis=0)
        return resampled[:target_frames].astype(np.float32, copy=False)

    @staticmethod
    def _to_channels(audio: np.ndarray, channels: int) -> np.ndarray:
        if audio.shape[1] == channels:
            return audio
        if channels == 1:
            return audio.mean(axis=1, keepdims=True)
        if audio.shape[1] == 1:
            return np.repeat(audio, channels, axis=1)
        repeats = int(np.ceil(channels / audio.shape[1]))
        return np.tile(audio, (1, repeats))[:, :channels]

    @staticmethod
    def _pad(audio: np.ndarray, frame_count: int) -> np.ndarray:
        if audio.shape[0] >= frame_count:
            return audio[:frame_count]
        return np.pad(audio, ((0, frame_count - audio.shape[0]), (0, 0)))

    @staticmethod
    def _resolve_options(
        preset: str,
        *,
        auto_balance: bool | None,
        music_ducking: bool | None,
        ducking_db: float | None,
        clarity: float | None,
        naturalness: float | None,
    ) -> dict[str, float | bool]:
        try:
            options = dict(MIX_PRESETS[preset])
        except KeyError as exc:
            raise ValueError(f"Unsupported mix preset: {preset}") from exc
        overrides = {
            "auto_balance": auto_balance,
            "music_ducking": music_ducking,
            "ducking_db": ducking_db,
            "clarity": clarity,
            "naturalness": naturalness,
        }
        for key, value in overrides.items():
            if value is not None:
                options[key] = value
        return options

    @classmethod
    def _prepare_vocal(
        cls,
        audio: np.ndarray,
        sample_rate: int,
        *,
        clarity: float,
        naturalness: float,
    ) -> np.ndarray:
        audio = cls._voice_band_filter(audio, sample_rate)
        audio = cls._de_ess(audio, sample_rate)
        audio = cls._compress_voice(audio, sample_rate)
        if clarity > 0:
            audio = cls._add_clarity(audio, sample_rate, clarity)
        if naturalness > 0:
            audio = cls._add_room_reflections(audio, sample_rate, naturalness)
        return audio

    @staticmethod
    def _sos_filter(audio: np.ndarray, sos: np.ndarray, *, zero_phase: bool) -> np.ndarray:
        if audio.shape[0] < 4:
            return audio
        try:
            if zero_phase:
                padlen = min(audio.shape[0] - 1, max(1, 3 * (2 * sos.shape[0] + 1)))
                return signal.sosfiltfilt(sos, audio, axis=0, padlen=padlen).astype(np.float32)
            return signal.sosfilt(sos, audio, axis=0).astype(np.float32)
        except ValueError:
            return signal.sosfilt(sos, audio, axis=0).astype(np.float32)

    @classmethod
    def _voice_band_filter(cls, audio: np.ndarray, sample_rate: int) -> np.ndarray:
        nyquist = sample_rate / 2
        highpass_cutoff = min(110.0, nyquist * 0.12)
        lowpass_cutoff = min(16000.0, nyquist * 0.92)
        if highpass_cutoff >= lowpass_cutoff:
            return audio
        highpass = signal.butter(2, highpass_cutoff / nyquist, btype="highpass", output="sos")
        lowpass = signal.butter(2, lowpass_cutoff / nyquist, btype="lowpass", output="sos")
        filtered = cls._sos_filter(audio, highpass, zero_phase=True)
        return cls._sos_filter(filtered, lowpass, zero_phase=True)

    @staticmethod
    def _block_rms(audio: np.ndarray, block_frames: int) -> np.ndarray:
        mono_power = np.mean(np.square(audio, dtype=np.float64), axis=1)
        block_count = int(np.ceil(mono_power.shape[0] / block_frames))
        padded = np.pad(mono_power, (0, block_count * block_frames - mono_power.shape[0]))
        return np.sqrt(padded.reshape(block_count, block_frames).mean(axis=1)).astype(np.float32)

    @staticmethod
    def _smooth_blocks(
        values: np.ndarray,
        block_seconds: float,
        *,
        attack_seconds: float,
        release_seconds: float,
    ) -> np.ndarray:
        attack = 1.0 - np.exp(-block_seconds / max(attack_seconds, 1e-4))
        release = 1.0 - np.exp(-block_seconds / max(release_seconds, 1e-4))
        smoothed = np.zeros_like(values, dtype=np.float32)
        current = 0.0
        for index, target in enumerate(values):
            coefficient = attack if target > current else release
            current += coefficient * (float(target) - current)
            smoothed[index] = current
        return smoothed

    @staticmethod
    def _expand_blocks(values: np.ndarray, frame_count: int, block_frames: int) -> np.ndarray:
        if frame_count <= 0:
            return np.zeros(0, dtype=np.float32)
        positions = np.minimum(
            np.arange(values.shape[0]) * block_frames + block_frames // 2,
            frame_count - 1,
        )
        return np.interp(np.arange(frame_count), positions, values).astype(np.float32)

    @classmethod
    def _de_ess(cls, audio: np.ndarray, sample_rate: int) -> np.ndarray:
        nyquist = sample_rate / 2
        low = min(5500.0, nyquist * 0.55)
        high = min(9000.0, nyquist * 0.9)
        if high <= low + 100:
            return audio
        bandpass = signal.butter(2, [low / nyquist, high / nyquist], btype="bandpass", output="sos")
        sibilance = cls._sos_filter(audio, bandpass, zero_phase=True)
        block_frames = max(64, round(sample_rate * 0.01))
        envelope = cls._block_rms(sibilance, block_frames)
        envelope_db = 20.0 * np.log10(np.maximum(envelope, 1e-7))
        threshold = float(np.quantile(envelope_db, 0.68))
        ceiling = max(float(np.quantile(envelope_db, 0.95)), threshold + 3.0)
        amount = np.clip((envelope_db - threshold) / (ceiling - threshold), 0.0, 1.0)
        amount = cls._smooth_blocks(
            amount,
            block_frames / sample_rate,
            attack_seconds=0.004,
            release_seconds=0.08,
        )
        amount = cls._expand_blocks(amount, audio.shape[0], block_frames)
        gain = (1.0 - 0.38 * amount)[:, None]
        return np.clip(audio - sibilance + sibilance * gain, -1.0, 1.0).astype(np.float32)

    @classmethod
    def _compress_voice(cls, audio: np.ndarray, sample_rate: int) -> np.ndarray:
        block_frames = max(64, round(sample_rate * 0.01))
        envelope = cls._block_rms(audio, block_frames)
        envelope_db = 20.0 * np.log10(np.maximum(envelope, 1e-7))
        threshold = float(np.quantile(envelope_db, 0.62))
        ratio = 3.0
        reduction_db = np.where(
            envelope_db > threshold,
            envelope_db - threshold - (envelope_db - threshold) / ratio,
            0.0,
        ).astype(np.float32)
        reduction_db = cls._smooth_blocks(
            reduction_db,
            block_frames / sample_rate,
            attack_seconds=0.012,
            release_seconds=0.09,
        )
        gain = np.power(10.0, -cls._expand_blocks(reduction_db, audio.shape[0], block_frames) / 20.0)
        compressed = audio * gain[:, None]
        before = cls._rms(audio)
        after = cls._rms(compressed)
        if before > 1e-7 and after > 1e-7:
            compressed *= min(1.5, before / after)
        return np.clip(compressed, -1.0, 1.0).astype(np.float32)

    @classmethod
    def _auto_balance(
        cls,
        vocal: np.ndarray,
        instrumental: np.ndarray,
        *,
        vocal_target: float,
        instrumental_target: float,
    ) -> tuple[np.ndarray, np.ndarray]:
        vocal_rms = cls._rms(vocal)
        instrumental_rms = cls._rms(instrumental)
        vocal_scale = cls._bounded_rms_scale(vocal_rms, target=vocal_target)
        instrumental_scale = cls._bounded_rms_scale(instrumental_rms, target=instrumental_target)
        return vocal * vocal_scale, instrumental * instrumental_scale

    @staticmethod
    def _rms(audio: np.ndarray) -> float:
        if audio.size == 0:
            return 0.0
        return float(np.sqrt(np.mean(np.square(audio, dtype=np.float64))))

    @staticmethod
    def _bounded_rms_scale(rms: float, *, target: float) -> float:
        if rms <= 1e-7:
            return 1.0
        requested = target / rms
        return float(np.clip(requested, 10 ** (-12 / 20), 10 ** (12 / 20)))

    @classmethod
    def _add_clarity(cls, audio: np.ndarray, sample_rate: int, amount: float) -> np.ndarray:
        if audio.shape[0] < 2 or amount <= 0:
            return audio
        nyquist = sample_rate / 2
        low = min(2200.0, nyquist * 0.45)
        high = min(4800.0, nyquist * 0.88)
        if high <= low + 100:
            return audio
        presence = signal.butter(2, [low / nyquist, high / nyquist], btype="bandpass", output="sos")
        band = cls._sos_filter(audio, presence, zero_phase=True)
        return np.clip(audio + band * (0.14 * amount), -1.0, 1.0).astype(np.float32)

    @staticmethod
    def _add_room_reflections(audio: np.ndarray, sample_rate: int, amount: float) -> np.ndarray:
        if audio.shape[0] < 2 or amount <= 0:
            return audio
        result = audio.copy()
        source = audio.mean(axis=1)
        tap_sets = (
            ((13, 0.055), (27, 0.042), (43, 0.03), (67, 0.02), (101, 0.012), (151, 0.007)),
            ((17, 0.052), (31, 0.04), (49, 0.028), (73, 0.019), (113, 0.011), (167, 0.006)),
        )
        for channel in range(audio.shape[1]):
            wet = np.zeros(audio.shape[0], dtype=np.float32)
            for delay_ms, reflection_level in tap_sets[channel % len(tap_sets)]:
                delay_frames = max(1, round(sample_rate * delay_ms / 1000))
                if delay_frames < audio.shape[0]:
                    wet[delay_frames:] += source[:-delay_frames] * reflection_level
            wet_filter = signal.butter(2, min(5000.0, sample_rate * 0.22) / (sample_rate / 2), btype="lowpass", output="sos")
            wet = AudioMixer._sos_filter(wet[:, None], wet_filter, zero_phase=False)[:, 0]
            result[:, channel] += wet * amount
        return np.clip(result, -1.0, 1.0).astype(np.float32)

    @classmethod
    def _duck_music(
        cls,
        vocal: np.ndarray,
        instrumental: np.ndarray,
        sample_rate: int,
        ducking_db: float,
    ) -> np.ndarray:
        if vocal.shape[0] == 0 or instrumental.shape[0] == 0 or ducking_db <= 0:
            return instrumental
        block_frames = max(64, round(sample_rate * 0.01))
        block_envelope = cls._block_rms(vocal, block_frames)
        envelope_db = 20.0 * np.log10(np.maximum(block_envelope, 1e-7))
        quiet = float(np.quantile(envelope_db, 0.2))
        active = float(np.quantile(envelope_db, 0.9))
        if np.max(envelope_db) < -50.0:
            return instrumental
        if active - quiet < 1.5:
            activity = np.clip((envelope_db + 50.0) / 20.0, 0.0, 1.0)
        else:
            threshold = max(-30.0, quiet + 1.5)
            ceiling = max(active, threshold + 3.0)
            activity = np.clip((envelope_db - threshold) / (ceiling - threshold), 0.0, 1.0)
        activity = cls._smooth_blocks(
            activity,
            block_frames / sample_rate,
            attack_seconds=0.08,
            release_seconds=0.5,
        )
        sample_activity = cls._expand_blocks(activity, vocal.shape[0], block_frames)

        broad_duck_db = min(1.5, ducking_db * 0.35)
        broad_gain = np.power(10.0, (-broad_duck_db * sample_activity) / 20.0).astype(np.float32)
        ducked = instrumental * broad_gain[:, None]

        nyquist = sample_rate / 2
        low = min(1500.0, nyquist * 0.35)
        high = min(4500.0, nyquist * 0.9)
        if high <= low + 100:
            return ducked
        pocket_filter = signal.butter(2, [low / nyquist, high / nyquist], btype="bandpass", output="sos")
        pocket = cls._sos_filter(instrumental, pocket_filter, zero_phase=True)
        pocket_gain = np.power(10.0, (-(ducking_db * 0.65) * sample_activity) / 20.0).astype(np.float32)
        return ducked + pocket * (pocket_gain[:, None] - 1.0)

    @staticmethod
    def _gain(decibels: float) -> float:
        return float(10 ** (decibels / 20))

    @staticmethod
    def _apply_fades(audio: np.ndarray, sample_rate: int, fade_in_ms: int, fade_out_ms: int) -> np.ndarray:
        result = audio.copy()
        if fade_in_ms > 0:
            fade_frames = min(result.shape[0], round(sample_rate * fade_in_ms / 1000))
            result[:fade_frames] *= np.linspace(0.0, 1.0, fade_frames, dtype=np.float32)[:, None]
        if fade_out_ms > 0:
            fade_frames = min(result.shape[0], round(sample_rate * fade_out_ms / 1000))
            result[-fade_frames:] *= np.linspace(1.0, 0.0, fade_frames, dtype=np.float32)[:, None]
        return result

    @staticmethod
    def _normalize(audio: np.ndarray, target_peak: float) -> np.ndarray:
        peak = float(np.max(np.abs(audio)))
        if peak > target_peak and peak > 0:
            audio = audio * (target_peak / peak)
        return np.clip(audio, -1.0, 1.0).astype(np.float32)

    @staticmethod
    def _encode_mp3(wav_path: Path) -> Path:
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            try:
                import imageio_ffmpeg

                ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
            except Exception as exc:
                raise AudioMixerUnavailable("FFmpeg is required for MP3 export") from exc
        mp3_path = wav_path.with_suffix(".mp3")
        result = subprocess.run(
            [ffmpeg, "-y", "-i", str(wav_path), "-codec:a", "libmp3lame", "-q:a", "2", str(mp3_path)],
            capture_output=True,
            text=True,
            errors="replace",
        )
        if result.returncode != 0:
            raise AudioMixerUnavailable((result.stderr or result.stdout or "MP3 export failed").strip()[-2000:])
        wav_path.unlink(missing_ok=True)
        return mp3_path
