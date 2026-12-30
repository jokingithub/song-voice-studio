import { useCallback, useEffect, useRef, useState } from 'react';
import { PollingAbortedError, type PollJobOptions } from '@/hooks/useJobPoller';
import type {
  Artifact,
  ConversionRequestPayload,
  ConversionSettings,
  Job,
  SongVersion,
} from '@/types/api';
import { songApi } from '../api';
import type { MixingFormState, SongArtifactsMap, TrackKey } from '../types';
import { toConversionSettings, toMixSettings } from '../utils/conversionParams';

export interface LocalEditPreviewState {
  projectId: string;
  jobId: string;
  previewArtifactId: string;
  baseArtifactId: string;
  segmentStartMs: number;
  segmentEndMs: number;
  crossfadeMs: number;
}

export interface UseLocalEditOptions {
  projectId?: string;
  artifacts: SongArtifactsMap;
  durationSec: number;
  conversionParams: ConversionRequestPayload;
  mixForm: MixingFormState;
  backingPitch: number;
  masterVol: number;
  stopPlayback: () => void;
  stopSnip: () => void;
  removeBuffers: (keys: TrackKey[]) => void;
  decodeArtifactToTrack: (artifactId: string, key: TrackKey, pitch?: number, signal?: AbortSignal) => Promise<void>;
  pollJob: (jobId: string, options?: PollJobOptions) => Promise<Job>;
  setArtifacts: React.Dispatch<React.SetStateAction<SongArtifactsMap>>;
  setMatchedGain: (gain: number) => void;
  onVersionApplied: (version: SongVersion) => Promise<void>;
  setBusyAction: (action: string | null) => void;
  setJobProgress: (progress: number) => void;
  setJobMsg: (msg: string) => void;
  setErrorMsg: (msg: string) => void;
}

export function useLocalEdit({
  projectId,
  artifacts,
  durationSec,
  conversionParams,
  mixForm,
  backingPitch,
  masterVol,
  stopPlayback,
  stopSnip,
  removeBuffers,
  decodeArtifactToTrack,
  pollJob,
  setArtifacts,
  setMatchedGain,
  onVersionApplied,
  setBusyAction,
  setJobProgress,
  setJobMsg,
  setErrorMsg,
}: UseLocalEditOptions) {
  const maxMs = artifacts.converted_vocal?.duration_ms || artifacts.vocals?.duration_ms || Math.round(durationSec * 1000);

  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(5);
  const [crossfadeMs, setCrossfadeMs] = useState(30);
  const [editName, setEditName] = useState('局部重做');
  const [overridePitch, setOverridePitch] = useState<number | null>(null);
  const [overrideRvcModelId, setOverrideRvcModelId] = useState<string>('');
  const [preview, setPreview] = useState<LocalEditPreviewState | null>(null);
  const [applying, setApplying] = useState(false);
  const [playingMode, setPlayingMode] = useState<'none' | 'preview' | 'base'>('none');

  const activeProjectIdRef = useRef<string | undefined>(projectId);
  const projectEpochRef = useRef(0);
  const decodeAbortRef = useRef<AbortController | null>(null);
  const seamAudioRef = useRef<HTMLAudioElement | null>(null);
  const stopTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  activeProjectIdRef.current = projectId;

  const stopSeamAudio = useCallback(() => {
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    if (seamAudioRef.current) {
      seamAudioRef.current.pause();
      seamAudioRef.current = null;
    }
    setPlayingMode('none');
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      decodeAbortRef.current?.abort();
      stopSeamAudio();
    };
  }, [stopSeamAudio]);

  // Invalidate in-flight local edits and clear preview when switching projects
  useEffect(() => {
    projectEpochRef.current += 1;
    decodeAbortRef.current?.abort();
    decodeAbortRef.current = null;
    stopSeamAudio();
    setPreview(null);
    setApplying(false);
  }, [projectId, stopSeamAudio]);

  // Keep endSec bounded when duration becomes known
  useEffect(() => {
    if (maxMs > 0) {
      const maxSec = maxMs / 1000;
      setStartSec((s) => Math.min(s, Math.max(0, maxSec - 0.5)));
      setEndSec((e) => {
        if (e <= 0 || e > maxSec) return Math.min(maxSec, 5);
        return e;
      });
    }
  }, [maxMs]);

  const resetLocalEdit = useCallback(() => {
    decodeAbortRef.current?.abort();
    decodeAbortRef.current = null;
    stopSeamAudio();
    setPreview(null);
    setOverridePitch(null);
    setOverrideRvcModelId('');
    setEditName('局部重做');
  }, [stopSeamAudio]);

  const baseArtifact = artifacts.converted_vocal ?? artifacts.vocals;
  const startMs = Math.max(0, Math.round(startSec * 1000));
  const rawEndMs = Math.round(endSec * 1000);
  const endMs = maxMs > 0 ? Math.min(maxMs, rawEndMs) : rawEndMs;
  const segLenMs = Math.max(0, endMs - startMs);
  const maxCrossfadeMs = Math.min(500, Math.floor(segLenMs / 2));
  const effectiveCrossfadeMs = Math.max(0, Math.min(maxCrossfadeMs, crossfadeMs));

  const buildEditConversion = useCallback((): ConversionSettings => {
    const base = toConversionSettings(conversionParams);
    return {
      ...base,
      ...(overridePitch !== null ? { pitch_shift: overridePitch } : {}),
      ...(base.engine === 'rvc' && overrideRvcModelId ? { voice_model_id: overrideRvcModelId } : {}),
    };
  }, [conversionParams, overridePitch, overrideRvcModelId]);

  const runPreviewEdit = useCallback(async () => {
    const targetPid = activeProjectIdRef.current;
    if (!targetPid || !artifacts.vocals || !baseArtifact) {
      setErrorMsg('缺少基准人声或分离人声，无法执行局部重做');
      return;
    }
    if (segLenMs < 100 || segLenMs > 60000) {
      setErrorMsg('局部重做选段长度需在 0.1 秒至 60 秒之间');
      return;
    }
    const conversion = buildEditConversion();
    if (conversion.engine === 'rvc' && !conversion.voice_model_id) {
      setErrorMsg('请先选择 RVC 音色模型');
      return;
    }
    if (conversion.engine === 'seedvc' && !conversion.reference_artifact_id) {
      setErrorMsg('请先上传或复用 Seed-VC 参考干声');
      return;
    }

    const epoch = projectEpochRef.current;
    stopPlayback();
    stopSnip();
    stopSeamAudio();
    setErrorMsg('');
    setBusyAction('local_edit_preview');
    setJobProgress(5);
    setJobMsg('正在生成局部重做接缝试听…');

    try {
      const job = await songApi.startEditPreview(targetPid, {
        base_artifact_id: baseArtifact.id,
        vocal_artifact_id: artifacts.vocals.id,
        segment_start_ms: startMs,
        segment_end_ms: endMs,
        crossfade_ms: effectiveCrossfadeMs,
        conversion,
      });

      if (!mountedRef.current || activeProjectIdRef.current !== targetPid || projectEpochRef.current !== epoch) {
        return;
      }

      const done = await pollJob(job.id, {
        label: '局部重做试听',
        onUpdate: (j) => {
          if (activeProjectIdRef.current !== targetPid || projectEpochRef.current !== epoch) return;
          setJobProgress(j.progress ?? 0);
          setJobMsg(j.message || '局部重做试听');
        },
      });

      if (!mountedRef.current || activeProjectIdRef.current !== targetPid || projectEpochRef.current !== epoch) {
        return;
      }

      const previewArtifactId = String(done.metrics?.preview_artifact_id ?? '');
      if (!previewArtifactId) {
        throw new Error('局部重做试听任务未返回预览音轨');
      }

      setPreview({
        projectId: targetPid,
        jobId: done.id,
        previewArtifactId,
        baseArtifactId: baseArtifact.id,
        segmentStartMs: startMs,
        segmentEndMs: endMs,
        crossfadeMs: effectiveCrossfadeMs,
      });
      setJobProgress(100);
      setJobMsg('局部重做试听已就绪，可从选区前 1 秒核对接缝');
    } catch (err) {
      if (err instanceof PollingAbortedError) return;
      if (mountedRef.current && activeProjectIdRef.current === targetPid && projectEpochRef.current === epoch) {
        setErrorMsg(err instanceof Error ? err.message : '局部重做试听失败');
      }
    } finally {
      if (mountedRef.current && projectEpochRef.current === epoch) {
        setBusyAction(null);
      }
    }
  }, [
    artifacts.vocals,
    baseArtifact,
    buildEditConversion,
    effectiveCrossfadeMs,
    endMs,
    pollJob,
    segLenMs,
    setBusyAction,
    setErrorMsg,
    setJobMsg,
    setJobProgress,
    startMs,
    stopPlayback,
    stopSeamAudio,
    stopSnip,
  ]);

  const playSeam = useCallback(
    async (mode: 'preview' | 'base') => {
      if (!preview || preview.projectId !== activeProjectIdRef.current) return;
      const targetArtifactId = mode === 'preview' ? preview.previewArtifactId : preview.baseArtifactId;

      stopPlayback();
      stopSnip();
      const wasSame = playingMode === mode;
      stopSeamAudio();
      if (wasSame) return;

      const audio = new Audio(songApi.artifactDownloadUrl(targetArtifactId));
      seamAudioRef.current = audio;
      audio.volume = Math.min(masterVol, 1);

      const preStartSec = Math.max(0, preview.segmentStartMs / 1000 - 1.0);
      const stopAfterSec = preview.segmentEndMs / 1000 + 1.2;

      audio.onended = () => {
        if (seamAudioRef.current === audio) stopSeamAudio();
      };

      try {
        await new Promise<void>((resolve, reject) => {
          const onLoaded = () => {
            audio.removeEventListener('loadedmetadata', onLoaded);
            audio.removeEventListener('error', onErr);
            resolve();
          };
          const onErr = () => {
            audio.removeEventListener('loadedmetadata', onLoaded);
            audio.removeEventListener('error', onErr);
            reject(new Error('无法加载试听音频'));
          };
          if (audio.readyState >= 1) {
            resolve();
          } else {
            audio.addEventListener('loadedmetadata', onLoaded);
            audio.addEventListener('error', onErr);
          }
        });

        if (seamAudioRef.current !== audio) return;
        if (Number.isFinite(audio.duration) && preStartSec < audio.duration) {
          audio.currentTime = preStartSec;
        }
        await audio.play();
        if (seamAudioRef.current !== audio) return;
        setPlayingMode(mode);

        const playWindowMs = Math.max(1000, Math.round((stopAfterSec - preStartSec) * 1000));
        stopTimerRef.current = window.setTimeout(() => {
          if (seamAudioRef.current === audio) stopSeamAudio();
        }, playWindowMs);
      } catch {
        if (seamAudioRef.current === audio) {
          stopSeamAudio();
          setErrorMsg('接缝试听播放失败，试听文件可能已被清理，请重新试听');
        }
      }
    },
    [masterVol, playingMode, preview, setErrorMsg, stopPlayback, stopSeamAudio, stopSnip],
  );

  const discardPreview = useCallback(() => {
    stopSeamAudio();
    setPreview(null);
    setJobMsg('已丢弃局部重做试听，保留原人声音轨');
  }, [setJobMsg, stopSeamAudio]);

  const applyPreview = useCallback(async () => {
    const targetPid = activeProjectIdRef.current;
    if (!targetPid || !preview || preview.projectId !== targetPid) return;

    const epoch = projectEpochRef.current;
    decodeAbortRef.current?.abort();
    const controller = new AbortController();
    decodeAbortRef.current = controller;

    stopPlayback();
    stopSnip();
    stopSeamAudio();
    setApplying(true);
    setErrorMsg('');

    try {
      const version = await songApi.applyLocalEdit(targetPid, preview.jobId, {
        name: editName.trim().slice(0, 80) || '局部重做',
        mix: toMixSettings(mixForm, backingPitch),
      });

      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        activeProjectIdRef.current !== targetPid ||
        projectEpochRef.current !== epoch
      ) {
        return;
      }

      const arts = await songApi.listArtifacts(targetPid);
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        activeProjectIdRef.current !== targetPid ||
        projectEpochRef.current !== epoch
      ) {
        return;
      }

      const latest: Partial<Record<Artifact['kind'], Artifact>> = {};
      for (const a of arts) latest[a.kind] = a;

      // Clear old converted & stale mix buffers before decoding newly spliced vocal
      removeBuffers(['converted', 'mix']);
      setMatchedGain(1);
      setArtifacts(latest);

      const newVocalId = latest.converted_vocal?.id || version.vocal_artifact_id;
      if (newVocalId) {
        await decodeArtifactToTrack(newVocalId, 'converted', 0, controller.signal);
      }

      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        activeProjectIdRef.current !== targetPid ||
        projectEpochRef.current !== epoch
      ) {
        return;
      }

      setPreview(null);
      await onVersionApplied(version);
      if (mountedRef.current && activeProjectIdRef.current === targetPid && projectEpochRef.current === epoch) {
        setJobMsg(`已应用局部重做并保存版本「${version.name}」`);
      }
    } catch (err) {
      if (
        !controller.signal.aborted &&
        mountedRef.current &&
        activeProjectIdRef.current === targetPid &&
        projectEpochRef.current === epoch
      ) {
        setErrorMsg(err instanceof Error ? err.message : '应用局部重做失败，请重新试听');
      }
    } finally {
      if (mountedRef.current && projectEpochRef.current === epoch) {
        setApplying(false);
      }
    }
  }, [
    backingPitch,
    decodeArtifactToTrack,
    editName,
    mixForm,
    onVersionApplied,
    preview,
    removeBuffers,
    setArtifacts,
    setErrorMsg,
    setJobMsg,
    setMatchedGain,
    stopPlayback,
    stopSeamAudio,
    stopSnip,
  ]);

  const previewStale = Boolean(
    preview && (preview.projectId !== projectId || (baseArtifact && preview.baseArtifactId !== baseArtifact.id)),
  );

  return {
    startSec,
    setStartSec,
    endSec,
    setEndSec,
    startMs,
    endMs,
    segLenMs,
    crossfadeMs: effectiveCrossfadeMs,
    maxCrossfadeMs,
    setCrossfadeMs,
    editName,
    setEditName,
    overridePitch,
    setOverridePitch,
    overrideRvcModelId,
    setOverrideRvcModelId,
    preview,
    previewStale,
    applying,
    playingMode,
    canEdit: Boolean(projectId && artifacts.vocals && baseArtifact),
    stopSeamAudio,
    resetLocalEdit,
    runPreviewEdit,
    playSeam,
    discardPreview,
    applyPreview,
  };
}
