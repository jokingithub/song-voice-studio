import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Pause, Play, RefreshCw, Upload } from 'lucide-react';
import { studioApi } from '@/api/client';
import { StudioProjectListView } from '@/components/studio/StudioProjectListView';
import { PollingAbortedError, useJobPoller } from '@/hooks/useJobPoller';
import { useSingleAudioPlayer } from '@/hooks/useSingleAudioPlayer';
import { useStudioProjectSelector } from '@/hooks/useStudioProjectSelector';
import type {
  AnalysisResult,
  RestorationRequest,
  RestorationResult,
  ScriptLine,
  SlicesRequest,
  SlicesResult,
  StemsMode,
  StemsResult,
  TranscriptionResult,
} from '@/types/api';
import {
  setAnalysisSuggestionsHandoff,
  setDubbingPromptHandoff,
  setScriptLinesHandoff,
} from '@/utils/studioHandoff';
import { AnalysisTab } from '../components/AnalysisTab';
import { RestorationTab } from '../components/RestorationTab';
import { StemsSlicesTab } from '../components/StemsSlicesTab';
import { TranscriptionTab } from '../components/TranscriptionTab';

type LabTab = 'analysis' | 'restoration' | 'stems' | 'transcription';

const AudioLabWorkspace: React.FC<{ projectId: string }> = ({ projectId }) => {
  const navigate = useNavigate();
  const selector = useStudioProjectSelector('song_conversion', projectId);
  const { activeJobId, pollJob, abortPolling, cancelActiveJob } = useJobPoller();
  const player = useSingleAudioPlayer();

  const [tab, setTab] = useState<LabTab>('analysis');
  const [selectedArtifactId, setSelectedArtifactId] = useState('');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
  const [restorationResult, setRestorationResult] = useState<RestorationResult | null>(null);
  const [stemsResult, setStemsResult] = useState<StemsResult | null>(null);
  const [slicesResult, setSlicesResult] = useState<SlicesResult | null>(null);
  const [transcriptionResult, setTranscriptionResult] = useState<TranscriptionResult | null>(null);
  const [editableSegments, setEditableSegments] = useState<ScriptLine[]>([]);
  const [exportingSrt, setExportingSrt] = useState(false);

  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const activeProjectRef = useRef(selector.selectedProjectId);
  activeProjectRef.current = selector.selectedProjectId;
  const activeArtifactRef = useRef(selectedArtifactId);
  activeArtifactRef.current = selectedArtifactId;

  const audioArtifacts = selector.artifacts.filter(
    (a) => a.kind !== 'video' && a.kind !== 'subtitle' && a.kind !== 'model',
  );

  // Clean up results and stop audio/polling when switching projects or switching selected artifact
  useEffect(() => {
    abortPolling();
    player.stop();
    setAnalysisResult(null);
    setRestorationResult(null);
    setStemsResult(null);
    setSlicesResult(null);
    setTranscriptionResult(null);
    setEditableSegments([]);
    setErrorMsg('');
    setBusyLabel(null);
    setProgress(0);
  }, [selector.selectedProjectId, selectedArtifactId, abortPolling, player.stop]);

  // Select sensible default artifact when artifacts load
  useEffect(() => {
    if (audioArtifacts.length === 0) {
      setSelectedArtifactId('');
      return;
    }
    setSelectedArtifactId((cur) => {
      if (cur && audioArtifacts.some((a) => a.id === cur)) return cur;
      const preferred =
        audioArtifacts.find((a) => a.kind === 'vocals') ||
        audioArtifacts.find((a) => a.kind === 'converted_vocal') ||
        audioArtifacts.find((a) => a.kind === 'source') ||
        audioArtifacts[0];
      return preferred.id;
    });
  }, [selector.artifacts]);

  const handleUploadAudio = async (file?: File) => {
    if (!file) return;
    setErrorMsg('');
    try {
      const { artifact } = await selector.uploadAudioToProject(file, 'reference');
      setSelectedArtifactId(artifact.id);
      setStatusMsg(`已上传音频 ${artifact.filename}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '上传音频失败');
    }
  };

  const runJob = async <T,>(
    label: string,
    submit: (pid: string, artId: string) => Promise<{ id: string }>,
    onDone: (metrics: T) => void | Promise<void>,
  ) => {
    const pid = selector.selectedProjectId;
    const artId = selectedArtifactId;
    if (!pid || !artId) return;
    player.stop();
    setErrorMsg('');
    setBusyLabel(label);
    setProgress(5);
    setStatusMsg(`正在提交${label}任务…`);
    try {
      const job = await submit(pid, artId);
      if (activeProjectRef.current !== pid || activeArtifactRef.current !== artId) return;
      const done = await pollJob(job.id, {
        label,
        onUpdate: (j) => {
          if (activeProjectRef.current !== pid || activeArtifactRef.current !== artId) return;
          setProgress(j.progress ?? 0);
          setStatusMsg(j.message || `${label}处理中…`);
        },
      });
      if (activeProjectRef.current !== pid || activeArtifactRef.current !== artId) return;
      await onDone(done.metrics as unknown as T);
      setProgress(100);
      setStatusMsg(`${label}完成`);
    } catch (err) {
      if (err instanceof PollingAbortedError) return;
      if (activeProjectRef.current === pid && activeArtifactRef.current === artId) {
        setErrorMsg(err instanceof Error ? err.message : `${label}失败`);
      }
    } finally {
      if (activeProjectRef.current === pid && activeArtifactRef.current === artId) {
        setBusyLabel(null);
      }
    }
  };

  const handleExportSrt = async () => {
    if (!selector.selectedProjectId || editableSegments.length === 0) return;
    setExportingSrt(true);
    setErrorMsg('');
    try {
      const blob = await studioApi.exportSubtitlesSrt(selector.selectedProjectId, editableSegments);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `transcript_${selector.selectedProjectId.slice(0, 8)}.srt`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '导出 SRT 失败');
    } finally {
      setExportingSrt(false);
    }
  };

  const handleSendToDubbingPrompt = () => {
    const joined = editableSegments.map((s) => s.text.trim()).filter(Boolean).join(' ');
    const art = audioArtifacts.find((a) => a.id === selectedArtifactId);
    setDubbingPromptHandoff({
      text: joined || transcriptionResult?.text || '',
      artifactId: selectedArtifactId,
      filename: art?.filename,
    });
    navigate('/dubbing');
  };

  const handleSendToScriptEditor = () => {
    if (!selector.selectedProjectId || editableSegments.length === 0) return;
    setScriptLinesHandoff({
      projectId: selector.selectedProjectId,
      lines: editableSegments,
    });
    navigate(`/video/${encodeURIComponent(selector.selectedProjectId)}`);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 26, padding: '0 8px', fontSize: 12, color: 'var(--text-primary)' }}
            onClick={() => navigate('/analysis')}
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
              maxWidth: '22vw',
            }}
            title={selector.selectedProject?.name ?? projectId}
          >
            {selector.selectedProject?.name ?? '加载工程中…'}
          </span>
          <div className="seg">
            {(
              [
                ['analysis', '声音分析与评分'],
                ['restoration', 'AI 音频修复'],
                ['stems', '分轨与切片'],
                ['transcription', '语音转写'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`seg-item ${tab === id ? 'active' : ''}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          className="btn"
          style={{ height: 28, flexShrink: 0 }}
          onClick={() => void selector.loadArtifacts(projectId)}
        >
          <RefreshCw size={13} /> 刷新
        </button>
      </div>

      {/* Input Track Selector Bar (scoped to current project) */}
      <div className="filter-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, flexWrap: 'wrap', minWidth: 0 }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
            当前分析音轨
            <select
              className="field-select"
              style={{ width: 300, height: 28, fontSize: 12 }}
              value={selectedArtifactId}
              onChange={(e) => setSelectedArtifactId(e.target.value)}
            >
              {audioArtifacts.length === 0 ? (
                <option value="">当前工程暂无音频，请点击右侧上传</option>
              ) : (
                audioArtifacts.map((a) => (
                  <option key={a.id} value={a.id}>
                    [{a.kind}] {a.filename}
                  </option>
                ))
              )}
            </select>
          </label>

          <button
            type="button"
            className={player.playingId === selectedArtifactId ? 'btn btn-accent' : 'btn'}
            style={{ height: 28, fontSize: 12 }}
            disabled={!selectedArtifactId}
            onClick={() => selectedArtifactId && void player.togglePlayArtifact(selectedArtifactId)}
          >
            {player.playingId === selectedArtifactId ? <Pause size={12} /> : <Play size={12} />}
            {player.playingId === selectedArtifactId ? '暂停试听' : '试听当前音轨'}
          </button>

          <button
            type="button"
            className="btn"
            style={{ height: 28, fontSize: 12 }}
            onClick={() => uploadInputRef.current?.click()}
          >
            <Upload size={12} /> 上传录音/音轨
          </button>
          <input
            ref={uploadInputRef}
            type="file"
            accept="audio/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              void handleUploadAudio(e.target.files?.[0]);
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
            gap: 6,
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span className="spin-ring" style={{ color: 'var(--accent-amber)' }} />
              {statusMsg || `${busyLabel}运行中…`}
              {activeJobId && (
                <button
                  type="button"
                  className="btn"
                  style={{ height: 22, fontSize: 11 }}
                  onClick={() => void cancelActiveJob().catch((e) => setErrorMsg(e.message))}
                >
                  取消任务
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
        <div style={{ maxWidth: 1400, width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {errorMsg && (
            <div
              className="studio-panel"
              style={{ padding: '10px 14px', borderColor: 'rgba(224,108,117,0.45)', color: '#f0959c', fontSize: 12.5 }}
            >
              {errorMsg}
            </div>
          )}

          {tab === 'analysis' && (
            <AnalysisTab
              projectId={selector.selectedProjectId}
              artifactId={selectedArtifactId}
              artifacts={audioArtifacts}
              busy={Boolean(busyLabel)}
              result={analysisResult}
              onRunAnalysis={(params) =>
                void runJob<AnalysisResult>(
                  '声音分析',
                  (pid, artId) => studioApi.startAnalysis(pid, { artifact_id: artId, ...params }),
                  (metrics) => setAnalysisResult(metrics),
                )
              }
              onApplyToWorkbench={(res) => {
                setAnalysisSuggestionsHandoff({
                  projectId: selector.selectedProjectId,
                  artifactId: res.artifact_id,
                  suggestions: res.suggestions,
                });
                navigate(`/projects/${selector.selectedProjectId}`);
              }}
              onApplyToTimeline={(res) => {
                setAnalysisSuggestionsHandoff({
                  projectId: selector.selectedProjectId,
                  artifactId: res.artifact_id,
                  suggestions: res.suggestions,
                });
                navigate(`/timeline/${encodeURIComponent(selector.selectedProjectId)}`);
              }}
            />
          )}

          {tab === 'restoration' && (
            <RestorationTab
              projectId={selector.selectedProjectId}
              artifactId={selectedArtifactId}
              busy={Boolean(busyLabel)}
              result={restorationResult}
              playingId={player.playingId}
              onRunRestoration={(params: Omit<RestorationRequest, 'artifact_id'>) =>
                void runJob<RestorationResult>(
                  'AI 音频修复',
                  (pid, artId) => studioApi.startRestoration(pid, { artifact_id: artId, ...params }),
                  async (metrics) => {
                    setRestorationResult(metrics);
                    await selector.loadArtifacts(selector.selectedProjectId);
                  },
                )
              }
              onTogglePlay={(id) => void player.togglePlayArtifact(id)}
            />
          )}

          {tab === 'stems' && (
            <StemsSlicesTab
              projectId={selector.selectedProjectId}
              artifactId={selectedArtifactId}
              busy={Boolean(busyLabel)}
              stemsResult={stemsResult}
              slicesResult={slicesResult}
              playingId={player.playingId}
              onRunStems={(mode: StemsMode) =>
                void runJob<StemsResult>(
                  '多轨分轨',
                  (pid, artId) => studioApi.startStems(pid, { artifact_id: artId, mode }),
                  async (metrics) => {
                    setStemsResult(metrics);
                    await selector.loadArtifacts(selector.selectedProjectId);
                  },
                )
              }
              onRunSlices={(params: Omit<SlicesRequest, 'artifact_id'>) =>
                void runJob<SlicesResult>(
                  '静音自动切片',
                  (pid, artId) => studioApi.startSlices(pid, { artifact_id: artId, ...params }),
                  async (metrics) => {
                    setSlicesResult(metrics);
                    await selector.loadArtifacts(selector.selectedProjectId);
                  },
                )
              }
              onTogglePlay={(id) => void player.togglePlayArtifact(id)}
            />
          )}

          {tab === 'transcription' && (
            <TranscriptionTab
              projectId={selector.selectedProjectId}
              artifactId={selectedArtifactId}
              busy={Boolean(busyLabel)}
              result={transcriptionResult}
              segments={editableSegments}
              exportingSrt={exportingSrt}
              onRunTranscription={(language, speakers) =>
                void runJob<TranscriptionResult>(
                  '本地语音转写',
                  (pid, artId) =>
                    studioApi.startTranscription(pid, {
                      artifact_id: artId,
                      language,
                      speakers,
                    }),
                  (metrics) => {
                    setTranscriptionResult(metrics);
                    setEditableSegments(metrics.segments ?? []);
                  },
                )
              }
              onUpdateSegment={(id, patch) =>
                setEditableSegments((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
              }
              onExportSrt={() => void handleExportSrt()}
              onSendToDubbingPrompt={handleSendToDubbingPrompt}
              onSendToScriptEditor={handleSendToScriptEditor}
            />
          )}
        </div>
      </div>
    </div>
  );
};

export const AudioLabPage: React.FC = () => {
  const { projectId } = useParams<{ projectId?: string }>();

  if (!projectId) {
    return (
      <StudioProjectListView
        title="声音分析与修复实验室"
        subtitle="点选工程进入声音分析、AI 修复、六分轨与语音转写"
        basePath="/analysis"
        defaultCreateMode="song_conversion"
        createPlaceholder="声音分析工程"
        createButtonLabel="新建分析工程"
        emptyTitle="还没有分析与修复工程"
        emptyDescription="新建工程或打开已有歌曲/配音工程，即可进行 F0 音域分析、AI 音频修复、乐器与和声分轨及本地语音转写。"
      />
    );
  }

  return <AudioLabWorkspace key={projectId} projectId={projectId} />;
};
