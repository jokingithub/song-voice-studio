import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Artifact, ConversionRequestPayload, ModelItem, Project } from '@/types/api';
import { songApi } from '../api';
import { INITIAL_TRACK_STATES } from '../constants';
import type { AbMode, SongArtifactsMap, StepId, TrackKey, TrackStateMap } from '../types';

export interface UseSongProjectOptions {
  routeProjectId?: string;
  abortPolling: () => void;
  stopPlayback: () => void;
  stopSnip: () => void;
  resetSnippet: () => void;
  clearBuffers: (keep?: TrackKey[]) => void;
  removeBuffers: (keys: TrackKey[]) => void;
  setPlayProgress: (progress: number) => void;
  setMatchedGain: (gain: number) => void;
  setSnipStartSec: (sec: number) => void;
  decodeArtifactToTrack: (artifactId: string, key: TrackKey, pitch?: number, signal?: AbortSignal) => Promise<void>;
  onRestoreConversion: (settings?: Partial<ConversionRequestPayload>) => void;
  onDefaultModelsLoaded: (defaults: { sepModel?: string; seedModel?: string; rvcModelIds?: string[] }) => void;
  onResetWorkflowExtras?: () => void;
  onProjectRestored?: (projectId: string) => void | Promise<void>;
  onSourceUploaded?: (projectId: string) => void | Promise<void>;
}

export function useSongProject({
  routeProjectId,
  abortPolling,
  stopPlayback,
  stopSnip,
  resetSnippet,
  clearBuffers,
  removeBuffers,
  setPlayProgress,
  setMatchedGain,
  setSnipStartSec,
  decodeArtifactToTrack,
  onRestoreConversion,
  onDefaultModelsLoaded,
  onResetWorkflowExtras,
  onProjectRestored,
  onSourceUploaded,
}: UseSongProjectOptions) {
  const navigate = useNavigate();
  const restoreRef = useRef<AbortController | null>(null);
  const activeProjectIdRef = useRef<string | undefined>(routeProjectId);

  const [project, setProject] = useState<Project | null>(null);
  activeProjectIdRef.current = routeProjectId ?? project?.id;
  const [projectName, setProjectName] = useState('未命名歌曲项目');
  const [step, setStep] = useState<StepId>(1);
  const [completedMax, setCompletedMax] = useState(0);
  const [artifacts, setArtifacts] = useState<SongArtifactsMap>({});
  const [projectReferences, setProjectReferences] = useState<Artifact[]>([]);
  const projectReferencesRef = useRef<Artifact[]>([]);
  projectReferencesRef.current = projectReferences;
  const [durationSec, setDurationSec] = useState(0);
  const [tracks, setTracks] = useState<TrackStateMap>(INITIAL_TRACK_STATES);
  const [abMode, setAbMode] = useState<AbMode>('converted');
  const [backingOverride, setBackingOverride] = useState<number | null>(null);
  const [backingLoading, setBackingLoading] = useState(false);

  const [models, setModels] = useState<ModelItem[]>([]);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [catalogModels, setCatalogModels] = useState<ModelItem[]>([]);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [jobProgress, setJobProgress] = useState(0);
  const [jobMsg, setJobMsg] = useState('等待导入原唱音频');
  const [errorMsg, setErrorMsg] = useState('');

  const registerProjectReference = useCallback((art: Artifact) => {
    setProjectReferences((prev) => {
      const exists = prev.some((item) => item.id === art.id);
      const next = exists ? prev.map((item) => (item.id === art.id ? art : item)) : [art, ...prev];
      projectReferencesRef.current = next;
      return next;
    });
  }, []);

  const selectProjectReferenceById = useCallback(
    async (referenceArtifactId?: string | null, explicitProjectId?: string) => {
      if (!referenceArtifactId) return;
      const existing = projectReferencesRef.current.find((item) => item.id === referenceArtifactId);
      if (existing) {
        setArtifacts((prev) => ({ ...prev, reference: existing }));
        return;
      }
      const targetPid = explicitProjectId ?? activeProjectIdRef.current;
      if (!targetPid) return;
      try {
        const allArts = await songApi.listArtifacts(targetPid, true);
        if (activeProjectIdRef.current !== targetPid) return;
        const refs = allArts.filter((a) => a.kind === 'reference');
        if (refs.length > 0) {
          setProjectReferences((prev) => {
            const byId = new Map(prev.map((r) => [r.id, r]));
            for (const r of refs) byId.set(r.id, r);
            return Array.from(byId.values());
          });
        }
        const matched = refs.find((a) => a.id === referenceArtifactId);
        if (matched && activeProjectIdRef.current === targetPid) {
          setArtifacts((prev) => ({ ...prev, reference: matched }));
        }
      } catch {
        // Ignore reference lookup failures; user can still pick a reference manually.
      }
    },
    [],
  );

  const refreshModels = useCallback(async () => {
    const [m, cat] = await Promise.all([songApi.listModels(), songApi.listModelCatalog()]);
    if (m) setModels(m);
    if (cat) setCatalogModels(cat);
    return { models: m, catalog: cat };
  }, []);

  // Load models and catalog once
  useEffect(() => {
    let active = true;
    void songApi.listModelCatalog().then((cat) => {
      if (active && cat) setCatalogModels(cat);
    });
    void songApi.listModels().then((m) => {
      if (!active) return;
      setModelsLoaded(true);
      if (!m) return;
      setModels(m);
      const uvr = m.filter((x) => x.engine === 'uvr5');
      const sv = m.filter((x) => x.engine === 'seedvc' && x.id !== 'seedvc-realtime');
      const rv = m.filter((x) => x.engine === 'rvc' && x.id !== 'rvc-base-assets');
      onDefaultModelsLoaded({
        sepModel: uvr[0]?.id,
        seedModel: sv.length
          ? sv.some((x) => x.id === 'seedvc-base-f0')
            ? 'seedvc-base-f0'
            : sv[0].id
          : undefined,
        rvcModelIds: rv.map((x) => x.id),
      });
    });
    return () => {
      active = false;
    };
  }, [onDefaultModelsLoaded]);

  const resetRenderedTracks = useCallback((keep?: TrackKey[]) => {
    restoreRef.current?.abort();
    resetSnippet();
    onResetWorkflowExtras?.();
    clearBuffers(keep);
    setBackingOverride(null);
    setMatchedGain(1);
    setTracks(INITIAL_TRACK_STATES);
    setPlayProgress(0);
  }, [clearBuffers, onResetWorkflowExtras, resetSnippet, setMatchedGain, setPlayProgress]);

  // Restore opened project or reset for new project
  useEffect(() => {
    abortPolling();
    stopPlayback();
    resetRenderedTracks();
    setDurationSec(0);
    setSnipStartSec(0);
    setArtifacts({});
    setProjectReferences([]);
    setErrorMsg('');
    setBusyAction(null);

    if (!routeProjectId) {
      setProject(null);
      setProjectName('未命名歌曲项目');
      setStep(1);
      setCompletedMax(0);
      setJobMsg('等待导入原唱音频');
      return;
    }

    const controller = new AbortController();
    restoreRef.current = controller;

    (async () => {
      setJobMsg('正在恢复项目音轨…');
      try {
        const [found, arts, historyArts] = await Promise.all([
          songApi.getProject(routeProjectId),
          songApi.listArtifacts(routeProjectId),
          songApi.listArtifacts(routeProjectId, true).catch(() => null),
        ]);
        if (controller.signal.aborted) return;
        setProject(found);
        setProjectName(found.name);

        const latest: SongArtifactsMap = {};
        for (const a of arts) latest[a.kind] = a;
        const refsSource = historyArts ?? arts;
        const refs = refsSource.filter((a) => a.kind === 'reference').reverse();
        projectReferencesRef.current = refs;
        setProjectReferences(refs);
        setArtifacts(latest);
        onRestoreConversion(latest.converted_vocal?.conversion);
        await onProjectRestored?.(routeProjectId);
        if (controller.signal.aborted) return;

        const srcDur = latest.source?.duration_ms ? latest.source.duration_ms / 1000 : 0;
        if (srcDur > 0) {
          setDurationSec(srcDur);
          setSnipStartSec(Math.min(Math.floor(srcDur * 0.2), Math.max(0, Math.floor(srcDur - 15))));
        }

        let maxS = latest.source ? 1 : 0;
        if (latest.vocals && latest.instrumental) maxS = 2;
        if (latest.converted_vocal) maxS = 4;
        if (latest.mix) maxS = 5;
        setCompletedMax(maxS);
        setStep(latest.mix ? 5 : latest.converted_vocal ? 4 : latest.vocals ? 3 : 1);

        if (latest.mix) {
          setTracks({
            source: { solo: false, mute: true },
            vocals: { solo: false, mute: true },
            inst: { solo: false, mute: true },
            converted: { solo: false, mute: true },
            mix: { solo: false, mute: false },
          });
        } else if (latest.converted_vocal) {
          setTracks({
            source: { solo: false, mute: true },
            vocals: { solo: false, mute: true },
            inst: { solo: false, mute: true },
            converted: { solo: true, mute: false },
            mix: { solo: false, mute: true },
          });
        } else if (latest.vocals) {
          setTracks({
            source: { solo: false, mute: true },
            vocals: { solo: false, mute: false },
            inst: { solo: false, mute: false },
            converted: { solo: false, mute: false },
            mix: { solo: false, mute: false },
          });
        } else {
          setTracks(INITIAL_TRACK_STATES);
        }

        const decodeJobs: Array<Promise<void>> = [];
        if (latest.source) decodeJobs.push(decodeArtifactToTrack(latest.source.id, 'source', 0, controller.signal));
        if (latest.vocals) decodeJobs.push(decodeArtifactToTrack(latest.vocals.id, 'vocals', 0, controller.signal));
        if (latest.converted_vocal) {
          decodeJobs.push(decodeArtifactToTrack(latest.converted_vocal.id, 'converted', 0, controller.signal));
        }
        if (latest.mix) decodeJobs.push(decodeArtifactToTrack(latest.mix.id, 'mix', 0, controller.signal));
        await Promise.allSettled(decodeJobs);

        if (!controller.signal.aborted) {
          setJobMsg(`已恢复项目（${arts.length} 个音频产物）`);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setErrorMsg(err instanceof Error ? err.message : '加载项目失败');
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    abortPolling,
    decodeArtifactToTrack,
    onProjectRestored,
    onRestoreConversion,
    resetRenderedTracks,
    routeProjectId,
    setSnipStartSec,
    stopPlayback,
  ]);

  const applyAbPreset = useCallback(
    (mode: AbMode) => {
      setAbMode(mode);
      setTracks({
        source: { solo: mode === 'source', mute: mode !== 'source' },
        vocals: {
          solo: mode === 'original',
          mute: mode !== 'original' && (mode !== 'mix_preview' || Boolean(artifacts.converted_vocal)),
        },
        inst: { solo: false, mute: mode !== 'mix_preview' },
        converted: { solo: mode === 'converted', mute: mode !== 'converted' && mode !== 'mix_preview' },
        mix: { solo: false, mute: true },
      });
    },
    [artifacts.converted_vocal],
  );

  const openStep = useCallback(
    (next: StepId) => {
      if (next === 5) applyAbPreset('mix_preview');
      if (next === 4) applyAbPreset(abMode);
      setStep(next);
    },
    [abMode, applyAbPreset],
  );

  const ensureProject = useCallback(
    async (fallbackName?: string): Promise<string> => {
      if (project?.id) return project.id;
      const created = await songApi.createProject(
        (projectName || fallbackName || '未命名歌曲项目').trim(),
      );
      setProject(created);
      setProjectName(created.name);
      navigate(`/projects/${created.id}`, { replace: true });
      return created.id;
    },
    [navigate, project?.id, projectName],
  );

  const uploadSource = useCallback(
    async (file?: File) => {
      if (!file || busyAction) return;
      stopPlayback();
      stopSnip();
      setErrorMsg('');
      setBusyAction('upload_source');
      setJobProgress(20);
      setJobMsg(`正在上传原唱 ${file.name}…`);
      try {
        const baseName = file.name.replace(/\.[^.]+$/, '');
        if (!project && projectName === '未命名歌曲项目') setProjectName(baseName);
        const pid = await ensureProject(baseName);
        activeProjectIdRef.current = pid;
        const art = await songApi.uploadSource(pid, file);
        if (activeProjectIdRef.current !== pid) return;
        resetRenderedTracks();
        setSnipStartSec(0);
        setDurationSec(0);
        setProject((prev) => prev && { ...prev, status: 'draft' });
        setArtifacts((prev) => ({ source: art, reference: prev.reference }));
        if (art.duration_ms) {
          const d = art.duration_ms / 1000;
          setDurationSec(d);
          setSnipStartSec(Math.min(Math.floor(d * 0.2), Math.max(0, Math.floor(d - 15))));
        }
        await decodeArtifactToTrack(art.id, 'source');
        if (activeProjectIdRef.current !== pid) return;
        setCompletedMax(1);
        setJobProgress(100);
        setJobMsg(`原唱已上传（${art.filename}）`);
        await onSourceUploaded?.(pid);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '原唱上传失败');
      } finally {
        setBusyAction(null);
      }
    },
    [
      busyAction,
      decodeArtifactToTrack,
      ensureProject,
      onSourceUploaded,
      project,
      projectName,
      resetRenderedTracks,
      setSnipStartSec,
      stopPlayback,
      stopSnip,
    ],
  );

  const syncBackingTrack = useCallback(
    (monitorPitch: number) => {
      const backingId = artifacts.instrumental?.id;
      const controller = new AbortController();
      stopPlayback();
      removeBuffers(['inst']);
      setBackingLoading(Boolean(backingId));
      if (backingId) {
        void decodeArtifactToTrack(backingId, 'inst', monitorPitch, controller.signal).finally(() => {
          if (!controller.signal.aborted) setBackingLoading(false);
        });
      }
      return () => controller.abort();
    },
    [artifacts.instrumental?.id, decodeArtifactToTrack, removeBuffers, stopPlayback],
  );

  return {
    project,
    projectName,
    setProjectName,
    step,
    setStep,
    openStep,
    completedMax,
    setCompletedMax,
    artifacts,
    setArtifacts,
    projectReferences,
    registerProjectReference,
    selectProjectReferenceById,
    durationSec,
    setDurationSec,
    tracks,
    setTracks,
    abMode,
    applyAbPreset,
    backingOverride,
    setBackingOverride,
    backingLoading,
    syncBackingTrack,
    models,
    modelsLoaded,
    catalogModels,
    refreshModels,
    busyAction,
    setBusyAction,
    jobProgress,
    setJobProgress,
    jobMsg,
    setJobMsg,
    errorMsg,
    setErrorMsg,
    ensureProject,
    resetRenderedTracks,
    uploadSource,
  };
}
