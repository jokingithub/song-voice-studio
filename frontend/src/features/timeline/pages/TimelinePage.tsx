import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Download,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { studioApi } from '@/api/client';
import { StudioProjectListView } from '@/components/studio/StudioProjectListView';
import { PollingAbortedError, useJobPoller } from '@/hooks/useJobPoller';
import { useSingleAudioPlayer } from '@/hooks/useSingleAudioPlayer';
import { useStudioProjectSelector } from '@/hooks/useStudioProjectSelector';
import type {
  AnalysisResult,
  ConversionSettings,
  ModelItem,
  PitchPoint,
  TimelineClip,
  TimelineRenderResult,
  TimelineState,
  TimelineTrack,
} from '@/types/api';
import {
  consumeAnalysisSuggestionsHandoff,
  type AnalysisSuggestionsHandoff,
} from '@/utils/studioHandoff';
import { ClipInspector } from '../components/ClipInspector';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

const TRACK_COLORS = ['#d99b43', '#61aed6', '#9589c4', '#4ade80', '#f472b6', '#38bdf8'];

function buildSuggestedConversion(
  handoff: AnalysisSuggestionsHandoff,
  rvcModels: ModelItem[],
  referenceArtifactId: string | null,
  existing?: ConversionSettings | null,
): ConversionSettings {
  const { pitch_shift, index_rate, protect } = handoff.suggestions;
  if (existing) {
    return {
      ...existing,
      pitch_shift,
      ...(existing.engine === 'rvc' ? { index_rate, protect } : {}),
    };
  }
  if (rvcModels.length > 0) {
    return {
      engine: 'rvc',
      voice_model_id: rvcModels[0].id,
      f0_method: 'rmvpe',
      pitch_shift,
      use_index: Boolean(rvcModels[0].index_model_id),
      index_model_id: rvcModels[0].index_model_id ?? null,
      index_rate,
      protect,
    };
  }
  return {
    engine: 'seedvc',
    voice_model_id: 'seedvc-base-f0',
    reference_artifact_id: referenceArtifactId,
    pitch_shift,
    f0_condition: true,
    diffusion_steps: 30,
  };
}

const TimelineWorkspace: React.FC<{ projectId: string }> = ({ projectId }) => {
  const navigate = useNavigate();
  const selector = useStudioProjectSelector('song_conversion', projectId);
  const { activeJobId, pollJob, abortPolling, cancelActiveJob } = useJobPoller();
  const player = useSingleAudioPlayer();

  const [models, setModels] = useState<ModelItem[]>([]);
  const [timeline, setTimeline] = useState<TimelineState>({ revision: 0, tracks: [] });
  const [dirty, setDirty] = useState(false);
  const [selectedRef, setSelectedRef] = useState<{ trackId: string; clipId: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [renderResult, setRenderResult] = useState<TimelineRenderResult | null>(null);
  const [pitchByClip, setPitchByClip] = useState<Record<string, PitchPoint[]>>({});
  const [analyzingClip, setAnalyzingClip] = useState(false);
  const [analysisHandoff, setAnalysisHandoff] = useState<AnalysisSuggestionsHandoff | null>(null);

  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const activeProjectRef = useRef(projectId);
  activeProjectRef.current = projectId;
  const editingLocked = saving || undoing || Boolean(busyLabel);
  const editingLockedRef = useRef(editingLocked);
  editingLockedRef.current = editingLocked;

  useEffect(() => {
    let active = true;
    void studioApi.listModels().then((m) => {
      if (active && m) setModels(m);
    });
    return () => {
      active = false;
    };
  }, []);

  const rvcModels = useMemo(
    () => models.filter((m) => m.engine === 'rvc' && m.id !== 'rvc-base-assets'),
    [models],
  );
  const audioArtifacts = useMemo(
    () => selector.artifacts.filter((a) => a.kind !== 'video' && a.kind !== 'subtitle' && a.kind !== 'model'),
    [selector.artifacts],
  );
  const referenceArtifacts = useMemo(
    () => selector.artifacts.filter((a) => a.kind === 'reference'),
    [selector.artifacts],
  );

  const rvcModelsRef = useRef(rvcModels);
  rvcModelsRef.current = rvcModels;
  const referenceArtifactsRef = useRef(referenceArtifacts);
  referenceArtifactsRef.current = referenceArtifacts;

  // Load timeline when project changes & consume any analysis suggestions handoff
  useEffect(() => {
    abortPolling();
    player.stop();
    setRenderResult(null);
    setSelectedRef(null);
    setPitchByClip({});
    setAnalyzingClip(false);
    setErrorMsg('');
    setDirty(false);
    setBusyLabel(null);
    setAnalysisHandoff(null);

    const pid = selector.selectedProjectId;
    if (!pid) {
      setTimeline({ revision: 0, tracks: [] });
      return;
    }

    let cancelled = false;
    void studioApi
      .getTimeline(pid)
      .then((state) => {
        if (cancelled || activeProjectRef.current !== pid) return;
        const handoff = consumeAnalysisSuggestionsHandoff(pid);
        if (handoff) {
          setAnalysisHandoff(handoff);
          // Apply suggestions immediately if a matching clip already exists in the timeline
          let appliedRef: { trackId: string; clipId: string } | null = null;
          const nextTracks = state.tracks.map((tr) => ({
            ...tr,
            clips: tr.clips.map((cl) => {
              if (!appliedRef && cl.artifact_id === handoff.artifactId) {
                appliedRef = { trackId: tr.id, clipId: cl.id };
                return {
                  ...cl,
                  conversion: buildSuggestedConversion(
                    handoff,
                    rvcModelsRef.current,
                    referenceArtifactsRef.current[0]?.id ?? null,
                    cl.conversion,
                  ),
                };
              }
              return cl;
            }),
          }));

          if (appliedRef) {
            setTimeline({ ...state, tracks: nextTracks });
            setSelectedRef(appliedRef);
            setDirty(true);
            setStatusMsg(
              `已自动应用声音分析建议（移调 ${handoff.suggestions.pitch_shift}，Index ${handoff.suggestions.index_rate.toFixed(2)}，Protect ${handoff.suggestions.protect.toFixed(2)}）到匹配片段`,
            );
          } else {
            setTimeline(state);
            setStatusMsg(
              `已加载分析参数建议（移调 ${handoff.suggestions.pitch_shift}，Index ${handoff.suggestions.index_rate.toFixed(2)}，Protect ${handoff.suggestions.protect.toFixed(2)}），可点击上方按钮快速应用`,
            );
          }
        } else {
          setTimeline(state);
          setStatusMsg(`已加载多轨时间线（rev ${state.revision}）`);
        }
      })
      .catch((err) => {
        if (!cancelled && activeProjectRef.current === pid) {
          setErrorMsg(err instanceof Error ? err.message : '读取时间线失败');
          setTimeline({ revision: 0, tracks: [] });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selector.selectedProjectId, abortPolling, player.stop]);

  const mutateTracks = useCallback((updater: (tracks: TimelineTrack[]) => TimelineTrack[]) => {
    if (editingLockedRef.current) return;
    setTimeline((prev) => ({ ...prev, tracks: updater(prev.tracks) }));
    setDirty(true);
  }, []);

  const addTrack = () => {
    if (editingLocked) return;
    const id = makeId('trk');
    mutateTracks((tracks) => [
      ...tracks,
      {
        id,
        name: `音轨 ${tracks.length + 1}`,
        mute: false,
        solo: false,
        pan: 0,
        gain_db: 0,
        clips: [],
      },
    ]);
  };

  const buildClipForArtifact = useCallback(
    (artId: string, withHandoff?: AnalysisSuggestionsHandoff | null): TimelineClip => {
      const art = audioArtifacts.find((a) => a.id === artId);
      const rawDur =
        art?.duration_ms != null && art.duration_ms > 0 ? Math.round(art.duration_ms) : 10000;
      const endMs = Math.max(1, Math.min(rawDur, 15000));
      const defaultFade = Math.min(30, Math.floor(endMs / 4));
      return {
        id: makeId('clip'),
        artifact_id: artId,
        start_ms: 0,
        end_ms: endMs,
        position_ms: 0,
        gain_db: 0,
        pitch_shift: 0,
        fade_in_ms: defaultFade,
        fade_out_ms: defaultFade,
        conversion: withHandoff
          ? buildSuggestedConversion(withHandoff, rvcModels, referenceArtifacts[0]?.id ?? null)
          : null,
        tuning: null,
      };
    },
    [audioArtifacts, referenceArtifacts, rvcModels],
  );

  const autoPopulateTracksFromProject = () => {
    if (editingLocked) return;
    const candidates = audioArtifacts.filter(
      (a) =>
        a.kind === 'vocals' ||
        a.kind === 'converted_vocal' ||
        a.kind === 'instrumental' ||
        a.kind === 'stem' ||
        a.kind === 'source' ||
        a.kind === 'reference',
    );
    const chosen = candidates.length > 0 ? candidates.slice(0, 6) : audioArtifacts.slice(0, 6);
    if (chosen.length === 0) {
      setErrorMsg('当前工程暂无音频素材，请先上传音频');
      return;
    }
    const newTracks: TimelineTrack[] = chosen.map((art, idx) => {
      const clip = buildClipForArtifact(art.id);
      return {
        id: makeId('trk'),
        name: art.filename.replace(/\.[^.]+$/, '') || `音轨 ${idx + 1}`,
        mute: false,
        solo: false,
        pan: 0,
        gain_db: 0,
        clips: [clip],
      };
    });
    mutateTracks((prev) => [...prev, ...newTracks]);
    if (newTracks[0]?.clips[0]) {
      setSelectedRef({ trackId: newTracks[0].id, clipId: newTracks[0].clips[0].id });
    }
    setStatusMsg(`已从当前工程导入 ${newTracks.length} 条音频自动建轨，点击「保存时间线」即可渲染。`);
  };

  const addClipToTrack = (trackId: string) => {
    if (editingLocked) return;
    const defaultArt =
      (analysisHandoff && audioArtifacts.find((a) => a.id === analysisHandoff.artifactId)) ||
      audioArtifacts.find((a) => a.kind === 'vocals') ||
      audioArtifacts.find((a) => a.kind === 'converted_vocal') ||
      audioArtifacts[0];
    if (!defaultArt) {
      setErrorMsg('当前工程暂无音频，请先上传素材');
      return;
    }
    const newClip = buildClipForArtifact(
      defaultArt.id,
      analysisHandoff && analysisHandoff.artifactId === defaultArt.id ? analysisHandoff : null,
    );
    mutateTracks((tracks) =>
      tracks.map((t) => (t.id === trackId ? { ...t, clips: [...t.clips, newClip] } : t)),
    );
    setSelectedRef({ trackId, clipId: newClip.id });
  };

  const applyHandoffToSelectedOrNew = () => {
    if (editingLocked || !analysisHandoff) return;
    if (selectedRef) {
      mutateTracks((trs) =>
        trs.map((t) =>
          t.id === selectedRef.trackId
            ? {
                ...t,
                clips: t.clips.map((c) =>
                  c.id === selectedRef.clipId
                    ? {
                        ...c,
                        conversion: buildSuggestedConversion(
                          analysisHandoff,
                          rvcModels,
                          referenceArtifacts[0]?.id ?? null,
                          c.conversion,
                        ),
                      }
                    : c,
                ),
              }
            : t,
        ),
      );
      setStatusMsg('已将分析建议参数应用到当前选中片段。');
      return;
    }

    const targetArt =
      audioArtifacts.find((a) => a.id === analysisHandoff.artifactId) ?? audioArtifacts[0];
    if (!targetArt) {
      setErrorMsg('未找到对应音频素材');
      return;
    }
    const clip = buildClipForArtifact(targetArt.id, analysisHandoff);
    if (timeline.tracks.length > 0) {
      const targetTrackId = timeline.tracks[0].id;
      mutateTracks((trs) =>
        trs.map((t) => (t.id === targetTrackId ? { ...t, clips: [...t.clips, clip] } : t)),
      );
      setSelectedRef({ trackId: targetTrackId, clipId: clip.id });
    } else {
      const trackId = makeId('trk');
      mutateTracks(() => [
        {
          id: trackId,
          name: '音轨 1',
          mute: false,
          solo: false,
          pan: 0,
          gain_db: 0,
          clips: [clip],
        },
      ]);
      setSelectedRef({ trackId, clipId: clip.id });
    }
    setStatusMsg('已按声音分析建议创建片段并应用推荐变声参数。');
  };

  const saveTimeline = async (): Promise<TimelineState | null> => {
    const pid = selector.selectedProjectId;
    if (!pid || saving || undoing) return null;
    setSaving(true);
    setErrorMsg('');
    try {
      const saved = await studioApi.putTimeline(pid, timeline);
      if (activeProjectRef.current !== pid) return null;
      setTimeline(saved);
      setDirty(false);
      setStatusMsg(`已保存时间线（rev ${saved.revision}）`);
      return saved;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存时间线失败');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleUndo = async () => {
    const pid = selector.selectedProjectId;
    if (!pid || saving || undoing) return;
    setUndoing(true);
    setErrorMsg('');
    try {
      const next = await studioApi.undoTimeline(pid, timeline.revision);
      if (activeProjectRef.current !== pid) return;
      setTimeline(next);
      setDirty(false);
      setSelectedRef(null);
      setPitchByClip({});
      setStatusMsg(`已撤销到时间线 rev ${next.revision}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '撤销失败');
    } finally {
      setUndoing(false);
    }
  };

  const handleRender = async (preview: boolean) => {
    const pid = selector.selectedProjectId;
    if (!pid || editingLocked) return;
    player.stop();
    let current = timeline;
    if (dirty) {
      const saved = await saveTimeline();
      if (!saved) return;
      current = saved;
    }
    setErrorMsg('');
    const label = preview ? '多轨试听渲染' : '多轨混音与分轨导出';
    setBusyLabel(label);
    setProgress(5);
    setStatusMsg(`正在提交${label}任务…`);

    try {
      const job = await studioApi.renderTimeline(pid, {
        revision: current.revision,
        preview,
        start_ms: 0,
        end_ms: null,
        export_stems: !preview,
      });
      if (activeProjectRef.current !== pid) return;
      const done = await pollJob(job.id, {
        label,
        onUpdate: (j) => {
          if (activeProjectRef.current !== pid) return;
          setProgress(j.progress ?? 0);
          setStatusMsg(j.message || `${label}处理中…`);
        },
      });
      if (activeProjectRef.current !== pid) return;
      const res = done.metrics as unknown as TimelineRenderResult;
      setRenderResult(res);
      setProgress(100);
      setStatusMsg(`${label}完成（复用未改动片段 ${res.reused_clips ?? 0} 个）`);
      await selector.loadArtifacts(pid);
    } catch (err) {
      if (err instanceof PollingAbortedError) return;
      if (activeProjectRef.current === pid) {
        setErrorMsg(err instanceof Error ? err.message : `${label}失败`);
      }
    } finally {
      if (activeProjectRef.current === pid) {
        setBusyLabel(null);
      }
    }
  };

  const selectedTrack = selectedRef ? timeline.tracks.find((t) => t.id === selectedRef.trackId) ?? null : null;
  const selectedClip =
    selectedTrack && selectedRef ? selectedTrack.clips.find((c) => c.id === selectedRef.clipId) ?? null : null;

  const handleAnalyzeSelectedClip = async () => {
    const pid = selector.selectedProjectId;
    if (!pid || !selectedClip || editingLocked) return;
    const targetClipId = selectedClip.id;
    const targetArtId = selectedClip.artifact_id;
    const targetStart = selectedClip.start_ms;
    const targetEnd = selectedClip.end_ms;
    setAnalyzingClip(true);
    setErrorMsg('');
    try {
      const job = await studioApi.startAnalysis(pid, {
        artifact_id: targetArtId,
        start_ms: targetStart,
        end_ms: targetEnd,
      });
      const done = await pollJob(job.id, { label: '片段音准分析' });
      if (activeProjectRef.current !== pid) return;
      const metrics = done.metrics as unknown as AnalysisResult;
      setPitchByClip((prev) => ({ ...prev, [targetClipId]: metrics.pitch ?? [] }));
      setStatusMsg('已加载该片段基频偏差，可在下方音高曲线画布编辑');
    } catch (err) {
      if (err instanceof PollingAbortedError) return;
      setErrorMsg(err instanceof Error ? err.message : '片段音准分析失败');
    } finally {
      setAnalyzingClip(false);
    }
  };

  const handleUpdateSelectedClip = (patch: Partial<TimelineClip>) => {
    if (!selectedTrack || !selectedClip || editingLocked) return;
    const rangeOrSourceChanged =
      (patch.artifact_id !== undefined && patch.artifact_id !== selectedClip.artifact_id) ||
      (patch.start_ms !== undefined && patch.start_ms !== selectedClip.start_ms) ||
      (patch.end_ms !== undefined && patch.end_ms !== selectedClip.end_ms);

    if (rangeOrSourceChanged) {
      if (analyzingClip) {
        abortPolling();
        setAnalyzingClip(false);
      }
      setPitchByClip((prev) => {
        if (!(selectedClip.id in prev)) return prev;
        const next = { ...prev };
        delete next[selectedClip.id];
        return next;
      });
    }

    mutateTracks((trs) =>
      trs.map((t) =>
        t.id === selectedTrack.id
          ? {
              ...t,
              clips: t.clips.map((c) => (c.id === selectedClip.id ? { ...c, ...patch } : c)),
            }
          : t,
      ),
    );
  };

  const totalTimelineMs = useMemo(() => {
    let maxEnd = 30000;
    for (const tr of timeline.tracks) {
      for (const cl of tr.clips) {
        const end = cl.position_ms + Math.max(1, cl.end_ms - cl.start_ms);
        if (end > maxEnd) maxEnd = end;
      }
    }
    return maxEnd;
  }, [timeline.tracks]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 26, padding: '0 8px', fontSize: 12, color: 'var(--text-primary)' }}
            disabled={editingLocked}
            onClick={() => navigate('/timeline')}
          >
            <ArrowLeft size={13} /> 工程列表
          </button>
          <span style={{ width: 1, height: 14, background: 'var(--border-medium)', flexShrink: 0 }} />
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '34vw',
            }}
            title={selector.selectedProject?.name ?? projectId}
          >
            {selector.selectedProject?.name ?? '加载工程中…'}
          </span>
          <span className="chip mono">
            rev {timeline.revision}
            {dirty ? ' · 未保存' : ''}
          </span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
            {timeline.tracks.length} 轨道
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className="btn"
            style={{ height: 27, fontSize: 12 }}
            disabled={!selector.selectedProjectId || editingLocked || timeline.revision <= 0}
            onClick={() => void handleUndo()}
          >
            <RotateCcw size={12} /> {undoing ? '撤销中…' : '撤销'}
          </button>
          <button
            type="button"
            className="btn"
            style={{ height: 27, fontSize: 12 }}
            disabled={!selector.selectedProjectId || editingLocked}
            onClick={() => void saveTimeline()}
          >
            <Save size={12} /> {saving ? '保存中…' : '保存时间线'}
          </button>
          <button
            type="button"
            className="btn"
            style={{ height: 27, fontSize: 12 }}
            disabled={!selector.selectedProjectId || editingLocked || timeline.tracks.length === 0}
            onClick={() => void handleRender(true)}
          >
            <Play size={12} /> 试听渲染
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 27, fontSize: 12 }}
            disabled={!selector.selectedProjectId || editingLocked || timeline.tracks.length === 0}
            onClick={() => void handleRender(false)}
          >
            <Sparkles size={12} /> 导出混音与分轨
          </button>
        </div>
      </div>

      <div className="filter-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 28, fontSize: 12 }}
            disabled={editingLocked}
            onClick={addTrack}
          >
            <Plus size={12} /> 新建轨道
          </button>

          {audioArtifacts.length > 0 && (
            <button
              type="button"
              className="btn"
              style={{ height: 28, fontSize: 12 }}
              disabled={editingLocked}
              onClick={autoPopulateTracksFromProject}
            >
              <Sparkles size={12} /> 导入工程音频建轨 ({audioArtifacts.length})
            </button>
          )}

          <button
            type="button"
            className="btn"
            style={{ height: 28, fontSize: 12 }}
            disabled={editingLocked}
            onClick={() => uploadInputRef.current?.click()}
          >
            <Upload size={12} /> 上传素材/参考音频
          </button>
          <input
            ref={uploadInputRef}
            type="file"
            accept="audio/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void selector.uploadAudioToProject(f, 'reference');
              e.target.value = '';
            }}
          />
        </div>
        {statusMsg && (
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {statusMsg}
          </span>
        )}
      </div>

      {busyLabel && (
        <div
          style={{
            padding: '8px 16px',
            background: 'rgba(217, 155, 67, 0.1)',
            borderBottom: '1px solid rgba(217, 155, 67, 0.35)',
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span className="spin-ring" style={{ color: 'var(--accent-amber)' }} />
              {statusMsg}
              {activeJobId && (
                <button
                  type="button"
                  className="btn"
                  style={{ height: 22, fontSize: 11 }}
                  onClick={() => void cancelActiveJob()}
                >
                  取消
                </button>
              )}
            </span>
            <span className="mono" style={{ color: 'var(--accent-amber)' }}>
              {progress}%
            </span>
          </div>
          <div className="hair-bar" style={{ height: 4 }}>
            <div className="hair-bar-fill" style={{ width: `${Math.max(8, progress)}%`, background: 'var(--accent-amber)' }} />
          </div>
        </div>
      )}

      <div className="scroll-page">
        <div style={{ maxWidth: 1440, width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {errorMsg && (
            <div
              className="studio-panel"
              style={{ padding: '10px 14px', borderColor: 'rgba(224,108,117,0.45)', color: '#f0959c', fontSize: 12.5 }}
            >
              {errorMsg}
            </div>
          )}

          {analysisHandoff && (
            <div
              className="studio-panel"
              style={{
                padding: '10px 14px',
                borderColor: 'rgba(56,189,248,0.45)',
                background: 'rgba(56,189,248,0.08)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
                fontSize: 12,
              }}
            >
              <span>
                来自声音分析的参数建议：移调{' '}
                <strong className="mono">{analysisHandoff.suggestions.pitch_shift}</strong> 半音 · Index Rate{' '}
                <strong className="mono">{analysisHandoff.suggestions.index_rate.toFixed(2)}</strong> · Protect{' '}
                <strong className="mono">{analysisHandoff.suggestions.protect.toFixed(2)}</strong>
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 26, fontSize: 11.5 }}
                  disabled={editingLocked}
                  onClick={applyHandoffToSelectedOrNew}
                >
                  {selectedClip ? '应用到当前选中片段' : '新建片段并应用建议'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ height: 26, fontSize: 11.5 }}
                  onClick={() => setAnalysisHandoff(null)}
                >
                  忽略
                </button>
              </div>
            </div>
          )}

          {/* Tracks & Visual Clip Arrangement */}
          <div className="studio-panel" style={{ overflow: 'hidden', opacity: editingLocked ? 0.82 : 1 }}>
            {timeline.tracks.length === 0 ? (
              <div
                style={{
                  padding: '44px 28px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  textAlign: 'center',
                  gap: 14,
                }}
              >
                <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}>
                  开始编排多轨合唱与 AI 音高校正
                </div>
                <div style={{ maxWidth: 580, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
                  支持为主唱、双人对唱、和声与伴奏分别建轨，在同一轨道重叠放置多个片段并设置交叉淡化，
                  还可为单个片段指定不同 RVC / Seed-VC 音色以及交互式音高曲线修音。
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center', marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={editingLocked}
                    onClick={addTrack}
                  >
                    <Plus size={13} /> 新建空白轨道
                  </button>
                  {audioArtifacts.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-accent"
                      disabled={editingLocked}
                      onClick={autoPopulateTracksFromProject}
                    >
                      <Sparkles size={13} /> 一键导入当前工程音频 ({audioArtifacts.length} 轨)
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    disabled={editingLocked}
                    onClick={() => uploadInputRef.current?.click()}
                  >
                    <Upload size={13} /> 上传本地音频素材
                  </button>
                </div>
              </div>
            ) : (
              timeline.tracks.map((track, tIdx) => {
                const color = TRACK_COLORS[tIdx % TRACK_COLORS.length];
                return (
                  <div
                    key={track.id}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '250px minmax(0, 1fr)',
                      borderBottom: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div
                      style={{
                        padding: '10px 12px',
                        background: 'var(--bg-panel)',
                        borderRight: '1px solid var(--border-subtle)',
                        borderLeft: `3px solid ${color}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <input
                          className="field-input"
                          style={{ height: 24, fontSize: 12, flex: 1 }}
                          value={track.name}
                          disabled={editingLocked}
                          onChange={(e) =>
                            mutateTracks((trs) =>
                              trs.map((t) => (t.id === track.id ? { ...t, name: e.target.value } : t)),
                            )
                          }
                        />
                        <button
                          type="button"
                          disabled={editingLocked}
                          onClick={() =>
                            mutateTracks((trs) =>
                              trs.map((t) => (t.id === track.id ? { ...t, solo: !t.solo } : t)),
                            )
                          }
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 4,
                            border: '1px solid var(--border-medium)',
                            background: track.solo ? 'var(--accent-amber)' : 'var(--bg-well)',
                            color: track.solo ? '#0a0a0c' : 'var(--text-secondary)',
                            fontSize: 10.5,
                            fontWeight: 600,
                            cursor: editingLocked ? 'not-allowed' : 'pointer',
                          }}
                        >
                          S
                        </button>
                        <button
                          type="button"
                          disabled={editingLocked}
                          onClick={() =>
                            mutateTracks((trs) =>
                              trs.map((t) => (t.id === track.id ? { ...t, mute: !t.mute } : t)),
                            )
                          }
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 4,
                            border: '1px solid var(--border-medium)',
                            background: track.mute ? 'rgba(224,108,117,0.22)' : 'var(--bg-well)',
                            color: track.mute ? '#f0959c' : 'var(--text-secondary)',
                            fontSize: 10.5,
                            fontWeight: 600,
                            cursor: editingLocked ? 'not-allowed' : 'pointer',
                          }}
                        >
                          M
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ height: 22, padding: '0 4px' }}
                          disabled={editingLocked}
                          onClick={() => {
                            if (selectedRef?.trackId === track.id) setSelectedRef(null);
                            mutateTracks((trs) => trs.filter((t) => t.id !== track.id));
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--text-muted)' }}>
                        <span>增益</span>
                        <input
                          type="range"
                          min={-24}
                          max={24}
                          step={0.5}
                          value={track.gain_db ?? 0}
                          disabled={editingLocked}
                          onChange={(e) =>
                            mutateTracks((trs) =>
                              trs.map((t) => (t.id === track.id ? { ...t, gain_db: Number(e.target.value) } : t)),
                            )
                          }
                          style={{ flex: 1 }}
                        />
                        <span className="mono" style={{ width: 38, textAlign: 'right' }}>
                          {(track.gain_db ?? 0).toFixed(1)}
                        </span>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--text-muted)' }}>
                        <span>声像</span>
                        <input
                          type="range"
                          min={-1}
                          max={1}
                          step={0.05}
                          value={track.pan ?? 0}
                          disabled={editingLocked}
                          onChange={(e) =>
                            mutateTracks((trs) =>
                              trs.map((t) => (t.id === track.id ? { ...t, pan: Number(e.target.value) } : t)),
                            )
                          }
                          style={{ flex: 1 }}
                        />
                        <span className="mono" style={{ width: 38, textAlign: 'right' }}>
                          {(track.pan ?? 0) === 0
                            ? 'C'
                            : (track.pan ?? 0) < 0
                            ? `L${Math.round(Math.abs(track.pan ?? 0) * 100)}`
                            : `R${Math.round((track.pan ?? 0) * 100)}`}
                        </span>
                      </div>

                      <button
                        type="button"
                        className="btn"
                        style={{ height: 24, fontSize: 11 }}
                        disabled={editingLocked}
                        onClick={() => addClipToTrack(track.id)}
                      >
                        <Plus size={11} /> 添加片段
                      </button>
                    </div>

                    <div
                      style={{
                        position: 'relative',
                        minHeight: 96,
                        background: 'var(--bg-well)',
                        padding: '10px 8px',
                        overflowX: 'auto',
                      }}
                    >
                      {track.clips.length === 0 ? (
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)', padding: '24px 12px' }}>
                          点击左侧「添加片段」放入音频；多个片段可重叠并设置淡入淡出
                        </div>
                      ) : (
                        <div style={{ position: 'relative', height: Math.max(66, track.clips.length * 36) }}>
                          {track.clips.map((cl, cIdx) => {
                            const leftPct = (cl.position_ms / totalTimelineMs) * 100;
                            const widthPct = Math.max(
                              6,
                              (Math.max(1, cl.end_ms - cl.start_ms) / totalTimelineMs) * 100,
                            );
                            const isSel = selectedRef?.trackId === track.id && selectedRef?.clipId === cl.id;
                            const artName =
                              audioArtifacts.find((a) => a.id === cl.artifact_id)?.filename ?? cl.artifact_id.slice(0, 8);
                            return (
                              <button
                                key={cl.id}
                                type="button"
                                disabled={editingLocked}
                                onClick={() => setSelectedRef({ trackId: track.id, clipId: cl.id })}
                                style={{
                                  position: 'absolute',
                                  top: (cIdx % 2) * 34,
                                  left: `${Math.min(94, leftPct)}%`,
                                  width: `${Math.min(100 - leftPct, widthPct)}%`,
                                  height: 30,
                                  borderRadius: 6,
                                  border: isSel ? '1.5px solid #ffffff' : `1px solid ${color}`,
                                  background: isSel ? `${color}55` : `${color}28`,
                                  color: 'var(--text-primary)',
                                  padding: '0 8px',
                                  textAlign: 'left',
                                  cursor: editingLocked ? 'not-allowed' : 'pointer',
                                  overflow: 'hidden',
                                  whiteSpace: 'nowrap',
                                  textOverflow: 'ellipsis',
                                  fontSize: 11,
                                }}
                                title={`${artName} · ${(cl.position_ms / 1000).toFixed(1)}s`}
                              >
                                <span style={{ fontWeight: 600 }}>{artName}</span>
                                {cl.conversion && (
                                  <span style={{ marginLeft: 6, color: 'var(--accent-amber)' }}>
                                    [{cl.conversion.engine.toUpperCase()}]
                                  </span>
                                )}
                                {cl.tuning && (
                                  <span style={{ marginLeft: 4, color: 'var(--accent-cyan)' }}>[修音]</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {selectedTrack && selectedClip && (
            <ClipInspector
              clip={selectedClip}
              artifacts={audioArtifacts}
              rvcModels={rvcModels}
              referenceArtifacts={referenceArtifacts}
              detectedPitch={pitchByClip[selectedClip.id] ?? []}
              analyzingPitch={analyzingClip}
              disabled={editingLocked}
              defaultSuggestions={analysisHandoff?.suggestions ?? null}
              onUpdateClip={handleUpdateSelectedClip}
              onDeleteClip={() => {
                if (editingLocked) return;
                mutateTracks((trs) =>
                  trs.map((t) =>
                    t.id === selectedTrack.id
                      ? { ...t, clips: t.clips.filter((c) => c.id !== selectedClip.id) }
                      : t,
                  ),
                );
                setSelectedRef(null);
              }}
              onAnalyzeClipPitch={() => void handleAnalyzeSelectedClip()}
            />
          )}

          {renderResult && (
            <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>多轨渲染输出（rev {renderResult.revision}）</span>
                  <span className="chip mono">复用未修改片段 {renderResult.reused_clips} 个</span>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className={player.playingId === renderResult.mix_artifact_id ? 'btn btn-accent' : 'btn btn-primary'}
                    onClick={() => void player.togglePlayArtifact(renderResult.mix_artifact_id)}
                  >
                    {player.playingId === renderResult.mix_artifact_id ? <Pause size={12} /> : <Play size={12} />}
                    {player.playingId === renderResult.mix_artifact_id ? '暂停完整混音' : '试听完整混音'}
                  </button>
                  <a
                    className="btn"
                    style={{ textDecoration: 'none' }}
                    href={studioApi.artifactDownloadUrl(renderResult.mix_artifact_id)}
                    download={`timeline_mix_rev${renderResult.revision}.wav`}
                  >
                    <Download size={12} /> 下载完整混音
                  </a>
                </div>
              </div>

              {renderResult.stems && renderResult.stems.length > 0 && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {renderResult.stems.map((st) => {
                    const trName =
                      timeline.tracks.find((t) => t.id === st.track_id)?.name ?? st.track_id.slice(0, 8);
                    return (
                      <div
                        key={st.artifact_id}
                        className="studio-well"
                        style={{ padding: '6px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                      >
                        <span style={{ fontSize: 11.5 }}>{trName}</span>
                        <button
                          type="button"
                          className="btn"
                          style={{ height: 22, fontSize: 11, padding: '0 6px' }}
                          onClick={() => void player.togglePlayArtifact(st.artifact_id)}
                        >
                          {player.playingId === st.artifact_id ? <Pause size={10} /> : <Play size={10} />}
                        </button>
                        <a
                          className="btn"
                          style={{ height: 22, fontSize: 11, padding: '0 6px', textDecoration: 'none' }}
                          href={studioApi.artifactDownloadUrl(st.artifact_id)}
                          download={`${trName}.wav`}
                        >
                          <Download size={10} />
                        </a>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const TimelinePage: React.FC = () => {
  const { projectId } = useParams<{ projectId?: string }>();
  const [searchParams] = useSearchParams();
  const queryProjectId = searchParams.get('projectId');

  if (!projectId && queryProjectId) {
    return <Navigate to={`/timeline/${encodeURIComponent(queryProjectId)}`} replace />;
  }

  if (!projectId) {
    return (
      <StudioProjectListView
        title="多轨合唱与修音"
        subtitle="点选工程进入多轨时间线与 AI 音高编辑"
        basePath="/timeline"
        defaultCreateMode="song_conversion"
        createPlaceholder="多轨合唱工程"
        createButtonLabel="新建多轨工程"
        emptyTitle="还没有多轨修音工程"
        emptyDescription="新建工程或打开已有歌曲工程，即可进行多轨编排、双人对唱分角色变声与 AI 音高曲线编辑。"
        preferredModes={['song_conversion']}
      />
    );
  }

  return <TimelineWorkspace key={projectId} projectId={projectId} />;
};
