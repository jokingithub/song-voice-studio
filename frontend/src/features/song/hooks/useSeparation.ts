import { useCallback, useState } from 'react';
import { PollingAbortedError, type PollJobOptions } from '@/hooks/useJobPoller';
import type { Artifact, Job } from '@/types/api';
import { songApi } from '../api';
import { INITIAL_TRACK_STATES } from '../constants';
import type { SeparationFormState, SongArtifactsMap, StepId, TrackKey, TrackStateMap } from '../types';

export interface UseSeparationOptions {
  projectId?: string;
  hasSource: boolean;
  stopPlayback: () => void;
  resetRenderedTracks: (keep?: TrackKey[]) => void;
  decodeArtifactToTrack: (artifactId: string, key: TrackKey) => Promise<void>;
  pollJob: (jobId: string, options?: PollJobOptions) => Promise<Job>;
  setArtifacts: React.Dispatch<React.SetStateAction<SongArtifactsMap>>;
  setTracks: React.Dispatch<React.SetStateAction<TrackStateMap>>;
  setCompletedMax: React.Dispatch<React.SetStateAction<number>>;
  setStep: React.Dispatch<React.SetStateAction<StepId>>;
  setBusyAction: (action: string | null) => void;
  setJobProgress: (progress: number) => void;
  setJobMsg: (msg: string) => void;
  setErrorMsg: (msg: string) => void;
  onSeparationCompleted?: () => void | Promise<void>;
}

export function useSeparation({
  projectId,
  hasSource,
  stopPlayback,
  resetRenderedTracks,
  decodeArtifactToTrack,
  pollJob,
  setArtifacts,
  setTracks,
  setCompletedMax,
  setStep,
  setBusyAction,
  setJobProgress,
  setJobMsg,
  setErrorMsg,
  onSeparationCompleted,
}: UseSeparationOptions) {
  const [form, setForm] = useState<SeparationFormState>({
    modelId: 'bs-roformer',
    preset: 'vocal_quality',
    dereverb: false,
    denoise: false,
  });

  const updateForm = useCallback((patch: Partial<SeparationFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
  }, []);

  const runSeparation = useCallback(async () => {
    if (!projectId || !hasSource) return;
    stopPlayback();
    setErrorMsg('');
    setBusyAction('separation');
    setJobProgress(5);
    setJobMsg('正在提交 UVR5 人声分离任务…');

    try {
      const job = await songApi.startSeparation(projectId, {
        model_id: form.modelId,
        preset: form.preset,
        denoise: form.denoise,
        dereverb: form.dereverb,
        skip_with_existing_inst: false,
      });

      await pollJob(job.id, {
        label: 'UVR5 人声分离',
        onUpdate: (j) => {
          setJobProgress(j.progress ?? 0);
          setJobMsg(j.message || 'UVR5 人声分离');
        },
      });

      const arts = await songApi.listArtifacts(projectId);
      resetRenderedTracks(['source']);
      const latest: Partial<Record<Artifact['kind'], Artifact>> = {};
      for (const a of arts) latest[a.kind] = a;
      setArtifacts(latest);

      if (latest.vocals) {
        await decodeArtifactToTrack(latest.vocals.id, 'vocals');
      }
      setTracks({ ...INITIAL_TRACK_STATES, source: { solo: false, mute: true } });
      setCompletedMax(2);
      setStep(3);
      setJobProgress(100);
      setJobMsg('人声与伴奏分离完成');
      await onSeparationCompleted?.();
    } catch (err) {
      if (err instanceof PollingAbortedError) return;
      setErrorMsg(err instanceof Error ? err.message : '人声分离失败');
    } finally {
      setBusyAction(null);
    }
  }, [
    resetRenderedTracks,
    decodeArtifactToTrack,
    form,
    hasSource,
    onSeparationCompleted,
    pollJob,
    projectId,
    setArtifacts,
    setBusyAction,
    setCompletedMax,
    setErrorMsg,
    setJobMsg,
    setJobProgress,
    setStep,
    setTracks,
    stopPlayback,
  ]);

  return {
    form,
    updateForm,
    runSeparation,
  };
}
