import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PollingAbortedError, type PollJobOptions } from '@/hooks/useJobPoller';
import type { ConversionRequestPayload, Job } from '@/types/api';
import { songApi } from '../api';
import type { SnippetLengthSec, SnippetState, StepId } from '../types';
import { buildPreviewParams, serializePreviewKey } from '../utils/conversionParams';

export interface UsePreviewOptions {
  projectId?: string;
  conversionParams: ConversionRequestPayload;
  hasVocals: boolean;
  hasReference: boolean;
  hasRvcModel: boolean;
  maxMs: number;
  backingId?: string;
  step: StepId;
  masterVol: number;
  stopMultitrack: () => void;
  pollJob: (jobId: string, options?: PollJobOptions) => Promise<Job>;
  setBusyAction: (action: string | null) => void;
  setJobProgress: (progress: number) => void;
  setJobMsg: (msg: string) => void;
  setErrorMsg: (msg: string) => void;
}

export function usePreview({
  projectId,
  conversionParams,
  hasVocals,
  hasReference,
  hasRvcModel,
  maxMs,
  backingId,
  step,
  masterVol,
  stopMultitrack,
  pollJob,
  setBusyAction,
  setJobProgress,
  setJobMsg,
  setErrorMsg,
}: UsePreviewOptions) {
  const [snipStartSec, setSnipStartSec] = useState(0);
  const [snipLenSec, setSnipLenSec] = useState<SnippetLengthSec>(15);
  const [snippet, setSnippet] = useState<SnippetState | null>(null);
  const [snipPlaying, setSnipPlaying] = useState('');
  const snipAudioRef = useRef<HTMLAudioElement | null>(null);

  const previewParams = useMemo(
    () =>
      buildPreviewParams({
        conversionParams,
        snipStartSec,
        snipLenSec,
        maxMs,
        instrumentalArtifactId: backingId,
      }),
    [conversionParams, snipStartSec, snipLenSec, maxMs, backingId],
  );

  const previewKey = useMemo(() => serializePreviewKey(previewParams), [previewParams]);
  const currentSnippet = snippet?.key === previewKey ? snippet : null;

  const stopSnip = useCallback(() => {
    snipAudioRef.current?.pause();
    snipAudioRef.current = null;
    setSnipPlaying('');
  }, []);

  useEffect(() => {
    stopSnip();
  }, [previewKey, step, stopSnip]);

  useEffect(() => {
    return () => {
      snipAudioRef.current?.pause();
      snipAudioRef.current = null;
    };
  }, []);

  const playSnippet = useCallback(
    async (artifactId: string) => {
      stopMultitrack();
      stopSnip();
      if (snipPlaying === artifactId) return;

      const audio = new Audio(songApi.artifactDownloadUrl(artifactId));
      snipAudioRef.current = audio;
      audio.volume = Math.min(masterVol, 1);
      audio.onended = () => {
        if (snipAudioRef.current === audio) stopSnip();
      };
      try {
        await audio.play();
        if (snipAudioRef.current === audio) setSnipPlaying(artifactId);
      } catch {
        if (snipAudioRef.current === audio) {
          setErrorMsg('试听文件无法播放，请重新生成片段');
        }
      }
    },
    [masterVol, setErrorMsg, snipPlaying, stopMultitrack, stopSnip],
  );

  const runSnippetPreview = useCallback(async () => {
    const useRvc = conversionParams.engine === 'rvc';
    if (!projectId || !hasVocals || (!useRvc && !hasReference) || (useRvc && !hasRvcModel)) return;

    stopMultitrack();
    stopSnip();
    setErrorMsg('');
    setBusyAction('preview');
    setJobProgress(5);
    setJobMsg('正在生成试听片段…');

    try {
      const job = await songApi.startConversionPreview(projectId, previewParams);
      const label = useRvc ? 'RVC 片段试听' : 'Seed-VC 片段试听';
      const done = await pollJob(job.id, {
        label,
        onUpdate: (j) => {
          setJobProgress(j.progress ?? 0);
          setJobMsg(j.message || label);
        },
      });
      const dry = String(done.metrics?.preview_artifact_id ?? '');
      const mixed = String(done.metrics?.preview_mix_artifact_id ?? '');
      if (!dry) throw new Error('试听任务未返回人声音轨');
      setSnippet({ key: previewKey, dry, mixed });
      setJobProgress(100);
      setJobMsg('试听片段已生成');
    } catch (err) {
      if (err instanceof PollingAbortedError) return;
      setErrorMsg(err instanceof Error ? err.message : '片段试听失败');
    } finally {
      setBusyAction(null);
    }
  }, [
    conversionParams.engine,
    hasReference,
    hasRvcModel,
    hasVocals,
    pollJob,
    previewKey,
    previewParams,
    projectId,
    setBusyAction,
    setErrorMsg,
    setJobMsg,
    setJobProgress,
    stopMultitrack,
    stopSnip,
  ]);

  const resetSnippet = useCallback(() => {
    stopSnip();
    setSnippet(null);
  }, [stopSnip]);

  return {
    snipStartSec,
    setSnipStartSec,
    snipLenSec,
    setSnipLenSec,
    previewParams,
    currentSnippet,
    snipPlaying,
    stopSnip,
    resetSnippet,
    playSnippet,
    runSnippetPreview,
  };
}
