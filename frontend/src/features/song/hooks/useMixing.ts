import { useCallback, useEffect, useState } from 'react';
import { PollingAbortedError, type PollJobOptions } from '@/hooks/useJobPoller';
import type { Artifact, Job, MixPresetItem, MixSettings } from '@/types/api';
import { songApi } from '../api';
import { DEFAULT_MIX_PRESETS } from '../constants';
import type { AbMode, MixingFormState, SongArtifactsMap, TrackKey, TrackStateMap } from '../types';

const INITIAL_MIXING_FORM: MixingFormState = {
  presetId: 'natural',
  liveOptimize: true,
  vocalDb: 0,
  instDb: 0,
  balanceMode: 'original',
  musicDucking: true,
  duckingDb: 1,
  clarity: 0.25,
  naturalness: 0.3,
  fadeInMs: 0,
  fadeOutMs: 0,
  autoLoudness: true,
  outFormat: 'wav',
  outSampleRate: 44100,
};

export interface UseMixingOptions {
  projectId?: string;
  artifacts: SongArtifactsMap;
  backingPitch: number;
  stopPlayback: () => void;
  decodeArtifactToTrack: (artifactId: string, key: TrackKey) => Promise<void>;
  pollJob: (jobId: string, options?: PollJobOptions) => Promise<Job>;
  applyAbPreset: (mode: AbMode) => void;
  setArtifacts: React.Dispatch<React.SetStateAction<SongArtifactsMap>>;
  setTracks: React.Dispatch<React.SetStateAction<TrackStateMap>>;
  setCompletedMax: React.Dispatch<React.SetStateAction<number>>;
  setBusyAction: (action: string | null) => void;
  setJobProgress: (progress: number) => void;
  setJobMsg: (msg: string) => void;
  setErrorMsg: (msg: string) => void;
}

export function useMixing({
  projectId,
  artifacts,
  backingPitch,
  stopPlayback,
  decodeArtifactToTrack,
  pollJob,
  applyAbPreset,
  setArtifacts,
  setTracks,
  setCompletedMax,
  setBusyAction,
  setJobProgress,
  setJobMsg,
  setErrorMsg,
}: UseMixingOptions) {
  const [mixPresets, setMixPresets] = useState<MixPresetItem[]>(DEFAULT_MIX_PRESETS);
  const [form, setForm] = useState<MixingFormState>(INITIAL_MIXING_FORM);
  const matchOriginal =
    form.balanceMode === 'original' && Boolean(artifacts.vocals) && Boolean(artifacts.converted_vocal);

  useEffect(() => {
    let active = true;
    void songApi
      .getMixPresets()
      .then((res) => {
        if (active && res.items?.length) setMixPresets(res.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const updateForm = useCallback((patch: Partial<MixingFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
  }, []);

  const restoreFromMixSettings = useCallback((mix?: MixSettings | null) => {
    if (!mix || Object.keys(mix).length === 0) return;
    setForm((prev) => ({
      ...prev,
      presetId: mix.preset ?? prev.presetId,
      vocalDb: typeof mix.vocal_gain_db === 'number' ? mix.vocal_gain_db : prev.vocalDb,
      instDb: typeof mix.instrumental_gain_db === 'number' ? mix.instrumental_gain_db : prev.instDb,
      balanceMode:
        mix.auto_balance === false
          ? 'manual'
          : mix.auto_balance === true
          ? 'original'
          : prev.balanceMode,
      musicDucking: typeof mix.music_ducking === 'boolean' ? mix.music_ducking : prev.musicDucking,
      duckingDb: typeof mix.ducking_db === 'number' ? mix.ducking_db : prev.duckingDb,
      clarity: typeof mix.clarity === 'number' ? mix.clarity : prev.clarity,
      naturalness: typeof mix.naturalness === 'number' ? mix.naturalness : prev.naturalness,
      fadeInMs: typeof mix.fade_in_ms === 'number' ? mix.fade_in_ms : prev.fadeInMs,
      fadeOutMs: typeof mix.fade_out_ms === 'number' ? mix.fade_out_ms : prev.fadeOutMs,
      autoLoudness: typeof mix.auto_loudness === 'boolean' ? mix.auto_loudness : prev.autoLoudness,
      outFormat: mix.format ?? prev.outFormat,
      outSampleRate: mix.sample_rate ?? prev.outSampleRate,
    }));
  }, []);

  const applyMixPreset = useCallback(
    (preset: MixPresetItem) => {
      setForm((prev) => ({
        ...prev,
        presetId: preset.id,
        balanceMode: preset.defaults.auto_balance ? 'original' : 'manual',
        musicDucking: Boolean(preset.defaults.music_ducking),
        duckingDb: preset.defaults.ducking_db,
        clarity: preset.defaults.clarity,
        naturalness: preset.defaults.naturalness,
        liveOptimize: true,
      }));
      applyAbPreset('mix_preview');
    },
    [applyAbPreset],
  );

  const runExportMix = useCallback(async () => {
    const vocalArt = artifacts.converted_vocal || artifacts.vocals;
    if (!projectId || !vocalArt || !artifacts.instrumental) return;

    stopPlayback();
    setErrorMsg('');
    setBusyAction('mix');
    setJobProgress(5);
    setJobMsg(
      `正在混音并导出 ${form.outFormat.toUpperCase()} (${(form.outSampleRate / 1000).toFixed(1)} kHz)…`,
    );

    try {
      const job = await songApi.startMixing(projectId, vocalArt.id, artifacts.instrumental.id, {
        preset: form.presetId,
        vocal_gain_db: form.vocalDb,
        instrumental_gain_db: form.instDb,
        instrumental_pitch_shift: backingPitch,
        original_vocal_artifact_id: matchOriginal ? artifacts.vocals?.id : undefined,
        auto_balance: !matchOriginal && form.balanceMode !== 'manual',
        music_ducking: form.musicDucking,
        ducking_db: form.duckingDb,
        clarity: form.clarity,
        naturalness: form.naturalness,
        fade_in_ms: form.fadeInMs,
        fade_out_ms: form.fadeOutMs,
        auto_loudness: form.autoLoudness,
        format: form.outFormat,
        sample_rate: form.outSampleRate,
      });

      await pollJob(job.id, {
        label: '人声优化混音与导出',
        onUpdate: (j) => {
          setJobProgress(j.progress ?? 0);
          setJobMsg(j.message || '人声优化混音与导出');
        },
      });

      const arts = await songApi.listArtifacts(projectId);
      const latest: Partial<Record<Artifact['kind'], Artifact>> = {};
      for (const a of arts) latest[a.kind] = a;
      setArtifacts(latest);
      if (latest.mix) {
        await decodeArtifactToTrack(latest.mix.id, 'mix');
      }
      setCompletedMax(5);
      setTracks({
        source: { solo: false, mute: true },
        vocals: { solo: false, mute: true },
        inst: { solo: false, mute: true },
        converted: { solo: false, mute: true },
        mix: { solo: false, mute: false },
      });
      setJobProgress(100);
      setJobMsg('最终混音成品已生成');
    } catch (err) {
      if (err instanceof PollingAbortedError) return;
      setErrorMsg(err instanceof Error ? err.message : '混音导出失败');
    } finally {
      setBusyAction(null);
    }
  }, [
    artifacts.converted_vocal,
    artifacts.instrumental,
    artifacts.vocals,
    backingPitch,
    decodeArtifactToTrack,
    form,
    matchOriginal,
    pollJob,
    projectId,
    setArtifacts,
    setBusyAction,
    setCompletedMax,
    setErrorMsg,
    setJobMsg,
    setJobProgress,
    setTracks,
    stopPlayback,
  ]);

  return {
    mixPresets,
    form,
    matchOriginal,
    updateForm,
    restoreFromMixSettings,
    applyMixPreset,
    runExportMix,
  };
}
