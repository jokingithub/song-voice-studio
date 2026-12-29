import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Artifact,
  ConversionRequestPayload,
  ConversionSettings,
  MixSettings,
  ModelItem,
  Preset,
  SongVersion,
} from '@/types/api';
import { songApi } from '../api';
import type { MixingFormState, SongArtifactsMap, TrackKey, TrackStateMap } from '../types';
import { toConversionSettings, toMixSettings } from '../utils/conversionParams';
import { backingShift } from '../utils/pitch';

export interface MissingVoiceWarning {
  engine: 'rvc' | 'seedvc';
  message: string;
  missingModelId?: string | null;
  missingIndexId?: string | null;
}

export interface UsePresetsAndVersionsOptions {
  projectId?: string;
  artifacts: SongArtifactsMap;
  projectReferences: Artifact[];
  rvcModels: ModelItem[];
  modelsLoaded: boolean;
  conversionParams: ConversionRequestPayload;
  mixForm: MixingFormState;
  backingPitch: number;
  stopPlayback: () => void;
  stopSnip: () => void;
  removeBuffers: (keys: TrackKey[]) => void;
  decodeArtifactToTrack: (artifactId: string, key: TrackKey, pitch?: number, signal?: AbortSignal) => Promise<void>;
  setArtifacts: React.Dispatch<React.SetStateAction<SongArtifactsMap>>;
  setTracks: React.Dispatch<React.SetStateAction<TrackStateMap>>;
  setBackingOverride: (shift: number | null) => void;
  setMatchedGain: (gain: number) => void;
  restoreConversion: (settings?: Partial<ConversionSettings>) => void;
  restoreMix: (mix?: MixSettings | null) => void;
  onSelectReferenceId?: (referenceArtifactId: string | null | undefined, explicitProjectId?: string) => void | Promise<void>;
  onAfterRestore?: () => void;
  setJobMsg: (msg: string) => void;
  setErrorMsg: (msg: string) => void;
}

export function usePresetsAndVersions({
  projectId,
  artifacts,
  projectReferences,
  rvcModels,
  modelsLoaded,
  conversionParams,
  mixForm,
  backingPitch,
  stopPlayback,
  stopSnip,
  removeBuffers,
  decodeArtifactToTrack,
  setArtifacts,
  setTracks,
  setBackingOverride,
  setMatchedGain,
  restoreConversion,
  restoreMix,
  onSelectReferenceId,
  onAfterRestore,
  setJobMsg,
  setErrorMsg,
}: UsePresetsAndVersionsOptions) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [versions, setVersions] = useState<SongVersion[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const [loadingPresets, setLoadingPresets] = useState(false);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);
  const [savingVersion, setSavingVersion] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [deletingPresetId, setDeletingPresetId] = useState<string | null>(null);
  const [missingWarning, setMissingWarning] = useState<MissingVoiceWarning | null>(null);
  const [pendingVoiceCheck, setPendingVoiceCheck] = useState<{
    conversion: ConversionSettings;
    isGlobalPreset: boolean;
  } | null>(null);

  const activeProjectIdRef = useRef<string | undefined>(projectId);
  const projectEpochRef = useRef(0);
  const versionReqSeqRef = useRef(0);
  const restoreAbortRef = useRef<AbortController | null>(null);
  const lastAutoRestoredKeyRef = useRef<string>('');
  const mountedRef = useRef(true);

  activeProjectIdRef.current = projectId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      restoreAbortRef.current?.abort();
    };
  }, []);

  // Invalidate any in-flight version operations when project changes
  useEffect(() => {
    projectEpochRef.current += 1;
    versionReqSeqRef.current += 1;
    restoreAbortRef.current?.abort();
    restoreAbortRef.current = null;
    lastAutoRestoredKeyRef.current = '';
    setRestoringId(null);
    setSavingVersion(false);
    setMissingWarning(null);
    setPendingVoiceCheck(null);
    if (!projectId) {
      setVersions([]);
      setActiveVersionId(null);
    }
  }, [projectId]);

  const inspectMissingVoice = useCallback(
    (conversion: ConversionSettings, isGlobalPreset: boolean): MissingVoiceWarning | null => {
      if (conversion.engine === 'rvc') {
        if (!modelsLoaded) return null;
        const modelId = conversion.voice_model_id;
        const found = modelId ? rvcModels.find((m) => m.id === modelId) : undefined;
        if (!modelId || !found) {
          return {
            engine: 'rvc',
            missingModelId: modelId,
            message: `目标 RVC 音色「${modelId || '未指定'}」当前未安装或已删除，请在下方重新指定可用音色。`,
          };
        }
        if (conversion.index_model_id && found.index_model_id !== conversion.index_model_id) {
          return {
            engine: 'rvc',
            missingModelId: modelId,
            missingIndexId: conversion.index_model_id,
            message: `关联的 .index 索引「${conversion.index_model_id}」已缺失，已保留音色并可在下方重新指定或关闭索引。`,
          };
        }
        return null;
      }

      const refId = conversion.reference_artifact_id;
      const refExistsInProject = Boolean(
        refId &&
          (artifacts.reference?.id === refId || projectReferences.some((item) => item.id === refId)),
      );
      if (isGlobalPreset || (refId && !refExistsInProject)) {
        if (!artifacts.reference?.id && !refExistsInProject) {
          return {
            engine: 'seedvc',
            message: '跨项目载入 Seed-VC 预设时，请在本项目重新上传或从音色库选择参考干声。',
          };
        }
        if (isGlobalPreset) {
          return {
            engine: 'seedvc',
            message: '已载入 Seed-VC 预设参数，请确认当前项目的参考干声是否为目标音色。',
          };
        }
      }
      return null;
    },
    [artifacts.reference?.id, modelsLoaded, projectReferences, rvcModels],
  );

  // Re-evaluate deferred missing-voice check once models finish loading
  useEffect(() => {
    if (!modelsLoaded || !pendingVoiceCheck) return;
    setMissingWarning(inspectMissingVoice(pendingVoiceCheck.conversion, pendingVoiceCheck.isGlobalPreset));
    setPendingVoiceCheck(null);
  }, [inspectMissingVoice, modelsLoaded, pendingVoiceCheck]);

  const loadPresets = useCallback(async () => {
    setLoadingPresets(true);
    try {
      const res = await songApi.listPresets();
      if (mountedRef.current) setPresets(res.items ?? []);
    } catch {
      // Backend may be offline or presets empty; keep existing list quiet.
    } finally {
      if (mountedRef.current) setLoadingPresets(false);
    }
  }, []);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const applySettingsToWorkbench = useCallback(
    (
      conversion: ConversionSettings,
      mix?: MixSettings | null,
      isGlobalPreset = false,
      explicitProjectId?: string,
    ) => {
      const sanitizedConversion: ConversionSettings =
        isGlobalPreset && conversion.engine === 'seedvc'
          ? { ...conversion, reference_artifact_id: artifacts.reference?.id ?? null }
          : conversion;

      restoreConversion(sanitizedConversion);
      if (!isGlobalPreset && sanitizedConversion.engine === 'seedvc' && sanitizedConversion.reference_artifact_id) {
        void onSelectReferenceId?.(sanitizedConversion.reference_artifact_id, explicitProjectId);
      }
      restoreMix(mix);

      if (typeof mix?.instrumental_pitch_shift === 'number') {
        const defaultShift = backingShift(sanitizedConversion.pitch_shift ?? 0);
        setBackingOverride(
          mix.instrumental_pitch_shift === defaultShift ? null : mix.instrumental_pitch_shift,
        );
      } else {
        setBackingOverride(null);
      }

      if (modelsLoaded || conversion.engine !== 'rvc') {
        setMissingWarning(inspectMissingVoice(conversion, isGlobalPreset));
      } else {
        setPendingVoiceCheck({ conversion, isGlobalPreset });
      }
    },
    [
      artifacts.reference?.id,
      inspectMissingVoice,
      modelsLoaded,
      onSelectReferenceId,
      restoreConversion,
      restoreMix,
      setBackingOverride,
    ],
  );

  const loadVersions = useCallback(
    async (pid?: string, applyActiveToForm = false) => {
      const targetId = pid ?? activeProjectIdRef.current;
      const seq = ++versionReqSeqRef.current;
      const epoch = projectEpochRef.current;
      if (!targetId) {
        setVersions([]);
        setActiveVersionId(null);
        setMissingWarning(null);
        return null;
      }
      setLoadingVersions(true);
      try {
        const res = await songApi.listSongVersions(targetId);
        if (
          !mountedRef.current ||
          versionReqSeqRef.current !== seq ||
          projectEpochRef.current !== epoch ||
          (activeProjectIdRef.current && activeProjectIdRef.current !== targetId)
        ) {
          return null;
        }
        const list = res.items ?? [];
        setVersions(list);
        setActiveVersionId(res.active_version_id ?? null);

        if (applyActiveToForm && res.active_version_id) {
          const restoreKey = `${targetId}:${res.active_version_id}`;
          if (lastAutoRestoredKeyRef.current !== restoreKey) {
            const active = list.find((v) => v.id === res.active_version_id);
            if (active) {
              lastAutoRestoredKeyRef.current = restoreKey;
              applySettingsToWorkbench(active.conversion, active.mix, false, targetId);
            }
          }
        }
        return res;
      } catch {
        if (mountedRef.current && versionReqSeqRef.current === seq && projectEpochRef.current === epoch) {
          setVersions([]);
          setActiveVersionId(null);
        }
        return null;
      } finally {
        if (mountedRef.current && versionReqSeqRef.current === seq && projectEpochRef.current === epoch) {
          setLoadingVersions(false);
        }
      }
    },
    [applySettingsToWorkbench],
  );

  const saveGlobalPreset = useCallback(
    async (name: string) => {
      const cleanName = name.trim().slice(0, 80);
      if (!cleanName) {
        setErrorMsg('请输入预设名称（1–80 字）');
        return false;
      }
      setSavingPreset(true);
      setErrorMsg('');
      try {
        const created = await songApi.createPreset({
          name: cleanName,
          conversion: toConversionSettings(conversionParams),
          mix: toMixSettings(mixForm, backingPitch),
        });
        if (mountedRef.current) {
          setPresets((prev) => [created, ...prev]);
          setJobMsg(`已保存全局预设「${created.name}」`);
        }
        return true;
      } catch (err) {
        if (mountedRef.current) {
          setErrorMsg(err instanceof Error ? err.message : '保存全局预设失败');
        }
        return false;
      } finally {
        if (mountedRef.current) setSavingPreset(false);
      }
    },
    [backingPitch, conversionParams, mixForm, setErrorMsg, setJobMsg],
  );

  const loadGlobalPreset = useCallback(
    (preset: Preset) => {
      applySettingsToWorkbench(preset.conversion, preset.mix, true);
      setJobMsg(`已载入全局预设「${preset.name}」`);
    },
    [applySettingsToWorkbench, setJobMsg],
  );

  const removeGlobalPreset = useCallback(
    async (presetId: string) => {
      setDeletingPresetId(presetId);
      setErrorMsg('');
      try {
        await songApi.deletePreset(presetId);
        if (mountedRef.current) {
          setPresets((prev) => prev.filter((p) => p.id !== presetId));
          setJobMsg('已删除全局预设');
        }
      } catch (err) {
        if (mountedRef.current) {
          setErrorMsg(err instanceof Error ? err.message : '删除全局预设失败');
        }
      } finally {
        if (mountedRef.current) setDeletingPresetId(null);
      }
    },
    [setErrorMsg, setJobMsg],
  );

  const saveProjectVersion = useCallback(
    async (name: string, overrideConversion?: ConversionSettings) => {
      const targetPid = activeProjectIdRef.current;
      if (!targetPid) {
        setErrorMsg('请先导入原唱并创建项目，再保存项目版本');
        return null;
      }
      const cleanName = name.trim().slice(0, 80);
      if (!cleanName) {
        setErrorMsg('请输入版本名称（1–80 字）');
        return null;
      }
      const epoch = projectEpochRef.current;
      const vocalId = artifacts.converted_vocal?.id ?? artifacts.vocals?.id ?? null;
      setSavingVersion(true);
      setErrorMsg('');
      try {
        const created = await songApi.saveSongVersion(targetPid, {
          name: cleanName,
          conversion: overrideConversion ?? toConversionSettings(conversionParams),
          mix: toMixSettings(mixForm, backingPitch),
          vocal_artifact_id: vocalId,
        });
        if (!mountedRef.current || activeProjectIdRef.current !== targetPid || projectEpochRef.current !== epoch) {
          return null;
        }
        await loadVersions(targetPid, false);
        if (mountedRef.current && activeProjectIdRef.current === targetPid && projectEpochRef.current === epoch) {
          setJobMsg(`已保存并激活版本「${created.name}」`);
        }
        return created;
      } catch (err) {
        if (mountedRef.current && activeProjectIdRef.current === targetPid && projectEpochRef.current === epoch) {
          setErrorMsg(err instanceof Error ? err.message : '保存项目版本失败');
        }
        return null;
      } finally {
        if (mountedRef.current && projectEpochRef.current === epoch) {
          setSavingVersion(false);
        }
      }
    },
    [
      artifacts.converted_vocal?.id,
      artifacts.vocals?.id,
      backingPitch,
      conversionParams,
      loadVersions,
      mixForm,
      setErrorMsg,
      setJobMsg,
    ],
  );

  const restoreProjectVersion = useCallback(
    async (versionId: string) => {
      const targetPid = activeProjectIdRef.current;
      if (!targetPid) return null;

      const epoch = projectEpochRef.current;
      restoreAbortRef.current?.abort();
      const controller = new AbortController();
      restoreAbortRef.current = controller;

      stopPlayback();
      stopSnip();
      setRestoringId(versionId);
      setErrorMsg('');

      try {
        const restored = await songApi.restoreSongVersion(targetPid, versionId);
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          activeProjectIdRef.current !== targetPid ||
          projectEpochRef.current !== epoch
        ) {
          return null;
        }

        const [arts] = await Promise.all([
          songApi.listArtifacts(targetPid),
          loadVersions(targetPid, false),
        ]);
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          activeProjectIdRef.current !== targetPid ||
          projectEpochRef.current !== epoch
        ) {
          return null;
        }

        const latest: Partial<Record<Artifact['kind'], Artifact>> = {};
        for (const a of arts) latest[a.kind] = a;

        // Always clear stale converted & mix buffers before loading restored tracks
        removeBuffers(['converted', 'mix']);
        setMatchedGain(1);
        setArtifacts(latest);
        onAfterRestore?.();
        applySettingsToWorkbench(restored.conversion, restored.mix, false, targetPid);

        const decodeJobs: Array<Promise<void>> = [];
        if (latest.converted_vocal) {
          decodeJobs.push(decodeArtifactToTrack(latest.converted_vocal.id, 'converted', 0, controller.signal));
        }
        if (latest.mix) {
          decodeJobs.push(decodeArtifactToTrack(latest.mix.id, 'mix', 0, controller.signal));
        }
        if (decodeJobs.length > 0) {
          await Promise.allSettled(decodeJobs);
        }

        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          activeProjectIdRef.current !== targetPid ||
          projectEpochRef.current !== epoch
        ) {
          return null;
        }

        if (latest.converted_vocal) {
          setTracks((prev) => ({
            ...prev,
            source: { solo: false, mute: true },
            vocals: { solo: false, mute: true },
            inst: { solo: false, mute: false },
            converted: { solo: false, mute: false },
            mix: { solo: false, mute: true },
          }));
        } else {
          // Restored version binds original separated vocal — hide newer converted track
          setTracks((prev) => ({
            ...prev,
            source: { solo: false, mute: true },
            vocals: { solo: false, mute: false },
            inst: { solo: false, mute: false },
            converted: { solo: false, mute: true },
            mix: { solo: false, mute: true },
          }));
        }

        setJobMsg(`已恢复版本「${restored.name}」并同步音轨`);
        return restored;
      } catch (err) {
        if (
          !controller.signal.aborted &&
          mountedRef.current &&
          activeProjectIdRef.current === targetPid &&
          projectEpochRef.current === epoch
        ) {
          setErrorMsg(err instanceof Error ? err.message : '恢复项目版本失败');
        }
        return null;
      } finally {
        if (mountedRef.current && projectEpochRef.current === epoch) {
          setRestoringId(null);
        }
      }
    },
    [
      applySettingsToWorkbench,
      decodeArtifactToTrack,
      loadVersions,
      onAfterRestore,
      removeBuffers,
      setArtifacts,
      setErrorMsg,
      setJobMsg,
      setMatchedGain,
      setTracks,
      stopPlayback,
      stopSnip,
    ],
  );

  const activeVersion = useMemo(
    () => versions.find((v) => v.id === activeVersionId) ?? null,
    [versions, activeVersionId],
  );

  return {
    presets,
    versions,
    activeVersionId,
    activeVersion,
    loadingPresets,
    loadingVersions,
    savingPreset,
    savingVersion,
    restoringId,
    deletingPresetId,
    missingWarning,
    clearMissingWarning: () => setMissingWarning(null),
    loadPresets,
    loadVersions,
    saveGlobalPreset,
    loadGlobalPreset,
    removeGlobalPreset,
    saveProjectVersion,
    restoreProjectVersion,
  };
}
