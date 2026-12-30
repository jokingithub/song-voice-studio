import { useCallback, useEffect, useRef, useState } from 'react';
import { PollingAbortedError, type PollJobOptions } from '@/hooks/useJobPoller';
import type {
  ComparisonResult,
  ConversionRequestPayload,
  ConversionSettings,
  Job,
  ModelItem,
} from '@/types/api';
import { songApi } from '../api';
import { summarizeConversion, toConversionSettings } from '../utils/conversionParams';

export interface DraftComparisonVariant {
  id: string;
  name: string;
  conversion: ConversionSettings;
}

export interface ComparisonRunState {
  projectId: string;
  segmentKey: string;
  results: ComparisonResult[];
}

export interface UseVoiceComparisonOptions {
  projectId?: string;
  vocalArtifactId?: string;
  instrumentalArtifactId?: string;
  segmentStartMs: number;
  segmentEndMs: number;
  conversionParams: ConversionRequestPayload;
  models: ModelItem[];
  referenceNames: Record<string, string>;
  stopPlayback: () => void;
  stopSnip: () => void;
  pollJob: (jobId: string, options?: PollJobOptions) => Promise<Job>;
  setBusyAction: (action: string | null) => void;
  setJobProgress: (progress: number) => void;
  setJobMsg: (msg: string) => void;
  setErrorMsg: (msg: string) => void;
  onSelectConversion: (conversion: ConversionSettings) => void;
}

export function useVoiceComparison({
  projectId,
  vocalArtifactId,
  instrumentalArtifactId,
  segmentStartMs,
  segmentEndMs,
  conversionParams,
  models,
  referenceNames,
  stopPlayback,
  stopSnip,
  pollJob,
  setBusyAction,
  setJobProgress,
  setJobMsg,
  setErrorMsg,
  onSelectConversion,
}: UseVoiceComparisonOptions) {
  const [drafts, setDrafts] = useState<DraftComparisonVariant[]>([]);
  const [runState, setRunState] = useState<ComparisonRunState | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  const activeProjectIdRef = useRef<string | undefined>(projectId);
  const projectEpochRef = useRef(0);
  const mountedRef = useRef(true);

  activeProjectIdRef.current = projectId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    projectEpochRef.current += 1;
    setDrafts([]);
    setRunState(null);
    setSelectedIndex(null);
  }, [projectId]);

  const segmentKey = `${vocalArtifactId ?? ''}:${instrumentalArtifactId ?? ''}:${segmentStartMs}:${segmentEndMs}`;

  const addVariantFromSettings = useCallback(
    (settings: ConversionSettings, customName?: string) => {
      if (settings.engine === 'rvc' && !settings.voice_model_id) {
        setErrorMsg('请先选择一个已安装的 RVC 音色模型，再加入对比列表');
        return false;
      }
      if (settings.engine === 'seedvc' && !settings.reference_artifact_id) {
        setErrorMsg('请先上传或复用一段 Seed-VC 参考干声，再加入对比列表');
        return false;
      }

      let added = false;
      setDrafts((prev) => {
        if (prev.length >= 8) {
          setErrorMsg('单次最多对比 8 个音色/参数版本');
          return prev;
        }
        const trimmed = (customName ?? '').trim();
        const fallbackName = summarizeConversion(settings, models, referenceNames);
        const name = (trimmed || fallbackName || `版本 ${prev.length + 1}`).slice(0, 80);
        added = true;
        return [
          ...prev,
          {
            id: `cmp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            name,
            conversion: settings,
          },
        ];
      });
      if (added) setErrorMsg('');
      return added;
    },
    [models, referenceNames, setErrorMsg],
  );

  const addCurrentVariant = useCallback(
    (customName?: string) => {
      return addVariantFromSettings(toConversionSettings(conversionParams), customName);
    },
    [addVariantFromSettings, conversionParams],
  );

  const renameVariant = useCallback((id: string, name: string) => {
    setDrafts((prev) => prev.map((v) => (v.id === id ? { ...v, name: name.slice(0, 80) } : v)));
  }, []);

  const removeVariant = useCallback((id: string) => {
    setDrafts((prev) => prev.filter((v) => v.id !== id));
  }, []);

  const clearDrafts = useCallback(() => {
    setDrafts([]);
    setRunState(null);
    setSelectedIndex(null);
  }, []);

  const resetComparison = useCallback(() => {
    setDrafts([]);
    setRunState(null);
    setSelectedIndex(null);
  }, []);

  const runComparison = useCallback(async () => {
    const targetPid = activeProjectIdRef.current;
    if (!targetPid || !vocalArtifactId) {
      setErrorMsg('请先完成人声分离再进行多音色对比');
      return;
    }
    if (drafts.length < 2 || drafts.length > 8) {
      setErrorMsg('请添加 2 至 8 个候选音色/参数版本后再开始对比');
      return;
    }
    const clampedEnd = Math.min(segmentStartMs + 60000, segmentEndMs);
    if (clampedEnd <= segmentStartMs) {
      setErrorMsg('请选择大于 0 秒的试听选段');
      return;
    }

    const epoch = projectEpochRef.current;
    const normalizedVariants = drafts.map((d, idx) => ({
      name: (d.name.trim() || `版本 ${idx + 1}`).slice(0, 80),
      conversion: d.conversion,
    }));

    stopPlayback();
    stopSnip();
    setErrorMsg('');
    setBusyAction('comparison');
    setJobProgress(5);
    setJobMsg(`正在生成 ${normalizedVariants.length} 个音色版本的对比试听…`);

    try {
      const job = await songApi.startComparison(targetPid, {
        vocal_artifact_id: vocalArtifactId,
        instrumental_artifact_id: instrumentalArtifactId ?? null,
        segment_start_ms: segmentStartMs,
        segment_end_ms: clampedEnd,
        variants: normalizedVariants,
      });

      if (!mountedRef.current || activeProjectIdRef.current !== targetPid || projectEpochRef.current !== epoch) {
        return;
      }

      const done = await pollJob(job.id, {
        label: '多音色对比试听',
        onUpdate: (j) => {
          if (activeProjectIdRef.current !== targetPid || projectEpochRef.current !== epoch) return;
          setJobProgress(j.progress ?? 0);
          setJobMsg(j.message || '多音色对比试听');
        },
      });

      if (!mountedRef.current || activeProjectIdRef.current !== targetPid || projectEpochRef.current !== epoch) {
        return;
      }

      const rawVariants = done.metrics?.variants;
      if (!Array.isArray(rawVariants) || rawVariants.length === 0) {
        throw new Error('对比任务未返回试听结果');
      }
      const results = rawVariants as ComparisonResult[];
      setRunState({ projectId: targetPid, segmentKey, results });
      setSelectedIndex(null);
      setJobProgress(100);
      setJobMsg(`已生成 ${results.length} 个等响度对比版本`);
    } catch (err) {
      if (err instanceof PollingAbortedError) return;
      if (mountedRef.current && activeProjectIdRef.current === targetPid && projectEpochRef.current === epoch) {
        setErrorMsg(err instanceof Error ? err.message : '多音色对比试听失败');
      }
    } finally {
      if (mountedRef.current && projectEpochRef.current === epoch) {
        setBusyAction(null);
      }
    }
  }, [
    drafts,
    instrumentalArtifactId,
    pollJob,
    segmentEndMs,
    segmentKey,
    segmentStartMs,
    setBusyAction,
    setErrorMsg,
    setJobMsg,
    setJobProgress,
    stopPlayback,
    stopSnip,
    vocalArtifactId,
  ]);

  const selectResult = useCallback(
    (index: number) => {
      if (!runState || runState.projectId !== activeProjectIdRef.current) return;
      const item = runState.results[index];
      if (!item) return;
      setSelectedIndex(index);
      onSelectConversion(item.conversion);
    },
    [onSelectConversion, runState],
  );

  const validRunState = runState && runState.projectId === projectId ? runState : null;
  const selectedResult =
    selectedIndex !== null && validRunState?.results[selectedIndex] ? validRunState.results[selectedIndex] : null;
  const resultsOutdated = Boolean(validRunState && validRunState.segmentKey !== segmentKey);

  return {
    drafts,
    results: validRunState?.results ?? [],
    resultsOutdated,
    selectedIndex,
    selectedResult,
    addCurrentVariant,
    addVariantFromSettings,
    renameVariant,
    removeVariant,
    clearDrafts,
    resetComparison,
    runComparison,
    selectResult,
  };
}
