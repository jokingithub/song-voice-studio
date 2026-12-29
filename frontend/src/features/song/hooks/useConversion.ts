import { useCallback, useMemo, useState } from 'react';
import { PollingAbortedError, type PollJobOptions } from '@/hooks/useJobPoller';
import type { Artifact, ConversionRequestPayload, Job, ModelItem, ReferenceVaultItem } from '@/types/api';
import { songApi } from '../api';
import type { AbMode, ConversionFormState, SongArtifactsMap, StepId, TrackKey } from '../types';
import { buildConversionParams, isPitchEnabled } from '../utils/conversionParams';

const INITIAL_CONVERSION_FORM: ConversionFormState = {
  engine: 'seedvc',
  seedModel: 'seedvc-base-f0',
  rvcModel: '',
  rvcUseIndex: true,
  rvcF0Method: 'rmvpe',
  rvcIndexRate: 0.5,
  rvcProtect: 0.33,
  stepsCount: 30,
  pitchShift: 0,
  lengthAdjust: 1.0,
  cfgRate: 0.7,
  autoF0: false,
};

export interface UseConversionOptions {
  projectId?: string;
  artifacts: SongArtifactsMap;
  rvcModels: ModelItem[];
  ensureProject: (fallbackName?: string) => Promise<string>;
  stopPlayback: () => void;
  stopSnip: () => void;
  removeBuffers: (keys: TrackKey[]) => void;
  decodeArtifactToTrack: (artifactId: string, key: TrackKey) => Promise<void>;
  pollJob: (jobId: string, options?: PollJobOptions) => Promise<Job>;
  setArtifacts: React.Dispatch<React.SetStateAction<SongArtifactsMap>>;
  setBackingOverride: (shift: number | null) => void;
  setMatchedGain: (gain: number) => void;
  setCompletedMax: React.Dispatch<React.SetStateAction<number>>;
  applyAbPreset: (mode: AbMode) => void;
  setStep: React.Dispatch<React.SetStateAction<StepId>>;
  setBusyAction: (action: string | null) => void;
  setJobProgress: (progress: number) => void;
  setJobMsg: (msg: string) => void;
  setErrorMsg: (msg: string) => void;
}

export function useConversion({
  projectId,
  artifacts,
  rvcModels,
  ensureProject,
  stopPlayback,
  stopSnip,
  removeBuffers,
  decodeArtifactToTrack,
  pollJob,
  setArtifacts,
  setBackingOverride,
  setMatchedGain,
  setCompletedMax,
  applyAbPreset,
  setStep,
  setBusyAction,
  setJobProgress,
  setJobMsg,
  setErrorMsg,
}: UseConversionOptions) {
  const [form, setForm] = useState<ConversionFormState>(INITIAL_CONVERSION_FORM);

  const updateForm = useCallback((patch: Partial<ConversionFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
  }, []);

  const applyDefaultModels = useCallback((defaults: { seedModel?: string; rvcModelIds?: string[] }) => {
    setForm((prev) => {
      const next = { ...prev };
      if (defaults.seedModel) next.seedModel = defaults.seedModel;
      if (defaults.rvcModelIds && defaults.rvcModelIds.length > 0) {
        next.rvcModel = defaults.rvcModelIds.includes(prev.rvcModel)
          ? prev.rvcModel
          : defaults.rvcModelIds[0];
      }
      return next;
    });
  }, []);

  const restoreFromConversion = useCallback((settings?: Partial<ConversionRequestPayload>) => {
    setForm((prev) => {
      const next: ConversionFormState = {
        ...prev,
        engine: settings?.engine ?? prev.engine,
        pitchShift: settings?.pitch_shift ?? 0,
      };
      if (settings?.engine === 'rvc') {
        if (settings.voice_model_id) next.rvcModel = settings.voice_model_id;
        next.rvcF0Method = settings.f0_method ?? 'rmvpe';
        next.rvcUseIndex = settings.use_index ?? Boolean(settings.index_rate);
        next.rvcIndexRate = settings.index_rate ?? 0.5;
        next.rvcProtect = settings.protect ?? 0.33;
      }
      return next;
    });
  }, []);

  const selectedRvcModel = useMemo(
    () => rvcModels.find((m) => m.id === form.rvcModel),
    [rvcModels, form.rvcModel],
  );

  const pitchEnabled = isPitchEnabled(form.engine, form.seedModel);

  const conversionParams = useMemo(
    () =>
      buildConversionParams({
        form,
        vocalArtifactId: artifacts.vocals?.id ?? '',
        referenceArtifactId: artifacts.reference?.id,
        selectedRvcModel,
      }),
    [form, artifacts.vocals?.id, artifacts.reference?.id, selectedRvcModel],
  );

  const uploadRef = useCallback(
    async (file?: File) => {
      if (!file) return;
      setErrorMsg('');
      setBusyAction('upload_ref');
      setJobMsg(`正在上传参考音频 ${file.name}…`);
      try {
        const pid = await ensureProject();
        const art = await songApi.uploadReference(pid, file);
        setArtifacts((prev) => ({ ...prev, reference: art }));
        setJobMsg(`参考音频已上传（${art.filename}）`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '参考音频上传失败');
      } finally {
        setBusyAction(null);
      }
    },
    [ensureProject, setArtifacts, setBusyAction, setErrorMsg, setJobMsg],
  );

  const reuseVaultRef = useCallback(
    async (item: ReferenceVaultItem) => {
      setErrorMsg('');
      setBusyAction('upload_ref');
      setJobMsg(`正在复用参考音色 ${item.filename}…`);
      try {
        const res = await fetch(item.download_url);
        if (!res.ok) throw new Error(`下载参考音色失败 (HTTP ${res.status})`);
        const blob = await res.blob();
        const file = new File([blob], item.filename, { type: blob.type || 'audio/wav' });
        await uploadRef(file);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '复用参考音色失败');
        setBusyAction(null);
      }
    },
    [setBusyAction, setErrorMsg, setJobMsg, uploadRef],
  );

  const runFullConversion = useCallback(async () => {
    const useRvc = form.engine === 'rvc';
    if (!projectId || !artifacts.vocals || (!useRvc && !artifacts.reference) || (useRvc && !form.rvcModel)) {
      return;
    }

    stopPlayback();
    stopSnip();
    setErrorMsg('');
    setBusyAction('conversion');
    setJobProgress(5);
    const label = useRvc ? 'RVC 整首人声变换' : 'Seed-VC 整首人声变换';
    setJobMsg(useRvc ? '正在执行 RVC 整首人声变换…' : '正在执行 Seed-VC 整首人声变换…');

    try {
      const job = await songApi.startConversion(projectId, conversionParams);
      await pollJob(job.id, {
        label,
        onUpdate: (j) => {
          setJobProgress(j.progress ?? 0);
          setJobMsg(j.message || label);
        },
      });

      removeBuffers(['converted', 'mix']);
      const arts = await songApi.listArtifacts(projectId);
      const latest: Partial<Record<Artifact['kind'], Artifact>> = {};
      for (const a of arts) latest[a.kind] = a;
      setBackingOverride(null);
      setMatchedGain(1);
      setArtifacts(latest);
      if (latest.converted_vocal) {
        await decodeArtifactToTrack(latest.converted_vocal.id, 'converted');
      }
      setCompletedMax(4);
      applyAbPreset('converted');
      setStep(4);
      setJobProgress(100);
      setJobMsg('整首变声人声已生成');
    } catch (err) {
      if (err instanceof PollingAbortedError) return;
      setErrorMsg(err instanceof Error ? err.message : '整首变声失败');
    } finally {
      setBusyAction(null);
    }
  }, [
    applyAbPreset,
    artifacts.reference,
    artifacts.vocals,
    conversionParams,
    decodeArtifactToTrack,
    form.engine,
    form.rvcModel,
    pollJob,
    projectId,
    removeBuffers,
    setArtifacts,
    setBackingOverride,
    setBusyAction,
    setCompletedMax,
    setErrorMsg,
    setJobMsg,
    setJobProgress,
    setMatchedGain,
    setStep,
    stopPlayback,
    stopSnip,
  ]);

  return {
    form,
    updateForm,
    applyDefaultModels,
    restoreFromConversion,
    selectedRvcModel,
    pitchEnabled,
    conversionParams,
    uploadRef,
    reuseVaultRef,
    runFullConversion,
  };
}
