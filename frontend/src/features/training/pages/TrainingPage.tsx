import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckSquare,
  Download,
  Headphones,
  PackageCheck,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Upload,
} from 'lucide-react';
import { studioApi } from '@/api/client';
import { StudioProjectListView } from '@/components/studio/StudioProjectListView';
import { PollingAbortedError, useJobPoller } from '@/hooks/useJobPoller';
import { useSingleAudioPlayer } from '@/hooks/useSingleAudioPlayer';
import { useStudioProjectSelector } from '@/hooks/useStudioProjectSelector';
import { useModelStore } from '@/stores/modelStore';
import type {
  Job,
  TrainingExportResult,
  TrainingListenResult,
  TrainingMetrics,
  TrainingPreparedClip,
  TrainingPrepareResult,
} from '@/types/api';
import { LossCurveCanvas } from '../components/LossCurveCanvas';

const CHECKPOINT_ESTIMATE_GB = 1.35;

function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '--';
  const sec = ms / 1000;
  return sec < 60 ? `${sec.toFixed(1)}s` : `${Math.floor(sec / 60)}m${Math.round(sec % 60)}s`;
}

function formatEta(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return '--';
  if (sec < 60) return `${Math.round(sec)} 秒`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m} 分 ${s} 秒`;
}

function isPrepareMetrics(m: unknown): m is TrainingPrepareResult {
  return Boolean(m && typeof m === 'object' && Array.isArray((m as { clips?: unknown }).clips));
}

function isRunMetrics(m: unknown): m is TrainingMetrics {
  if (!m || typeof m !== 'object') return false;
  const candidate = m as { epoch?: unknown; checkpoints?: unknown; losses?: unknown };
  return (
    typeof candidate.epoch === 'number' &&
    Array.isArray(candidate.checkpoints) &&
    Array.isArray(candidate.losses)
  );
}

function isListenMetrics(m: unknown): m is TrainingListenResult {
  return Boolean(
    m && typeof m === 'object' && typeof (m as { audio_artifact_id?: unknown }).audio_artifact_id === 'string',
  );
}

function isExportMetrics(m: unknown): m is TrainingExportResult {
  return Boolean(
    m &&
      typeof m === 'object' &&
      typeof (m as { voice_model_id?: unknown }).voice_model_id === 'string' &&
      typeof (m as { pth_artifact_id?: unknown }).pth_artifact_id === 'string',
  );
}

function isActiveJobStatus(status: Job['status']): boolean {
  return status === 'queued' || status === 'running';
}

const TrainingWorkspace: React.FC<{ projectId: string }> = ({ projectId }) => {
  const navigate = useNavigate();
  const { refreshModels } = useModelStore();
  const proj = useStudioProjectSelector('song_conversion', projectId);
  const player = useSingleAudioPlayer();
  const poller = useJobPoller();

  const activeProjectIdRef = useRef(projectId);
  activeProjectIdRef.current = projectId;
  const pollJobRef = useRef(poller.pollJob);
  pollJobRef.current = poller.pollJob;

  const [uploadingFiles, setUploadingFiles] = useState(false);

  // Stage 1: Prepare
  const [selectedRawIds, setSelectedRawIds] = useState<string[]>([]);
  const [denoise, setDenoise] = useState(true);
  const [dereverb, setDereverb] = useState(false);
  const [minSilenceMs, setMinSilenceMs] = useState(300);
  const [maxClipMs, setMaxClipMs] = useState(10000);
  const [prepareJobId, setPrepareJobId] = useState<string>('');
  const [preparedClips, setPreparedClips] = useState<TrainingPreparedClip[]>([]);
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);

  // Stage 2: Train
  const [epochs, setEpochs] = useState(10);
  const [batchSize, setBatchSize] = useState(2);
  const [saveEvery, setSaveEvery] = useState(1);
  const [learningRate, setLearningRate] = useState(0.0001);
  const [trainingJobId, setTrainingJobId] = useState<string>('');
  const [trainingStatus, setTrainingStatus] = useState<string>('');
  const [trainingProgress, setTrainingProgress] = useState<number>(0);
  const [trainingMetrics, setTrainingMetrics] = useState<TrainingMetrics | null>(null);
  const [resumeJobId, setResumeJobId] = useState<string>('');
  const [resumeEpoch, setResumeEpoch] = useState<number | ''>('');

  // History of training jobs in this project
  const [historyJobs, setHistoryJobs] = useState<Job[]>([]);

  // Stage 3: Listen & Export
  const [targetEpoch, setTargetEpoch] = useState<number | ''>('');
  const [listenSampleId, setListenSampleId] = useState<string>('');
  const [listenResult, setListenResult] = useState<TrainingListenResult | null>(null);
  const [exportName, setExportName] = useState('');
  const [exportResult, setExportResult] = useState<TrainingExportResult | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const audioArtifacts = useMemo(
    () =>
      proj.artifacts.filter(
        (a) =>
          a.kind === 'reference' ||
          a.kind === 'source' ||
          a.kind === 'vocals' ||
          a.kind === 'processed' ||
          a.kind === 'slice' ||
          a.kind === 'recording',
      ),
    [proj.artifacts],
  );

  // Sync default raw selection & sample audio when artifacts change
  useEffect(() => {
    setSelectedRawIds((prev) => {
      const valid = prev.filter((id) => audioArtifacts.some((a) => a.id === id));
      if (valid.length > 0) return valid;
      return audioArtifacts.filter((a) => a.kind === 'reference').map((a) => a.id);
    });
    setListenSampleId((prev) => {
      if (prev && audioArtifacts.some((a) => a.id === prev)) return prev;
      return audioArtifacts[0]?.id ?? '';
    });
  }, [audioArtifacts]);

  const restoreResumeSourceFromMetrics = useCallback(
    (metrics: TrainingMetrics, jobsList: Job[], chosenEpoch?: number | '') => {
      if (typeof metrics.prepare_job_id === 'string' && metrics.prepare_job_id.trim()) {
        const prepId = metrics.prepare_job_id.trim();
        setPrepareJobId(prepId);
        const matchedPrepare = jobsList.find((j) => j.id === prepId && isPrepareMetrics(j.metrics));
        if (matchedPrepare && isPrepareMetrics(matchedPrepare.metrics)) {
          setPreparedClips(matchedPrepare.metrics.clips);
        }
      }
      if (Array.isArray(metrics.clip_ids) && metrics.clip_ids.length > 0) {
        const validClipIds = metrics.clip_ids.filter((id): id is string => typeof id === 'string' && id.length > 0);
        if (validClipIds.length > 0) {
          setSelectedClipIds(validClipIds);
        }
      }
      const ckpt =
        typeof chosenEpoch === 'number'
          ? chosenEpoch
          : metrics.checkpoints.length > 0
            ? metrics.checkpoints[metrics.checkpoints.length - 1]
            : 0;
      const origEpochs = typeof metrics.epochs === 'number' && metrics.epochs > 0 ? metrics.epochs : 0;
      if (origEpochs > 0 || ckpt > 0) {
        setEpochs(Math.max(origEpochs || 10, ckpt > 0 ? ckpt + 1 : 1));
      }
    },
    [],
  );

  const applyRunJobSnapshot = useCallback(
    (job: Job, jobsList: Job[] = []) => {
      setTrainingJobId(job.id);
      setTrainingStatus(job.status);
      setTrainingProgress(job.progress);
      const metrics = job.metrics;
      if (isRunMetrics(metrics)) {
        setTrainingMetrics(metrics);
        if (metrics.checkpoints.length > 0) {
          const lastCkpt = metrics.checkpoints[metrics.checkpoints.length - 1];
          setTargetEpoch(lastCkpt);
          setResumeJobId(job.id);
          setResumeEpoch(lastCkpt);
          restoreResumeSourceFromMetrics(metrics, jobsList, lastCkpt);
        } else {
          setTargetEpoch('');
          restoreResumeSourceFromMetrics(metrics, jobsList);
        }
      } else {
        setTrainingMetrics(null);
        setTargetEpoch('');
      }
    },
    [restoreResumeSourceFromMetrics],
  );

  const loadProjectTrainingHistory = useCallback(
    async (projectId: string, resumeActivePolling = false) => {
      if (!projectId) {
        setHistoryJobs([]);
        return;
      }
      try {
        const jobs = await studioApi.listProjectJobs(projectId, 'training', 30);
        if (activeProjectIdRef.current !== projectId) return;
        setHistoryJobs(jobs);

        // Always restore latest completed prepare job without stale cur || retention
        const latestPrepare = jobs.find((j) => j.status === 'completed' && isPrepareMetrics(j.metrics));
        if (latestPrepare && isPrepareMetrics(latestPrepare.metrics)) {
          const clips = latestPrepare.metrics.clips;
          setPrepareJobId(latestPrepare.id);
          setPreparedClips(clips);
          setSelectedClipIds(clips.filter((c) => c.score >= 50).map((c) => c.artifact_id));
        } else {
          setPrepareJobId('');
          setPreparedClips([]);
          setSelectedClipIds([]);
        }

        // Prioritize active queued/running job by engine (queued jobs start in stage 'validating')
        const activeJob = jobs.find((j) => isActiveJobStatus(j.status));
        const isJobTrainingRun = (j: Job) =>
          j.engine === 'rvc-training' || j.stage === 'training' || isRunMetrics(j.metrics);
        const latestRun =
          (activeJob && isJobTrainingRun(activeJob) ? activeJob : null) ??
          jobs.find((j) => isRunMetrics(j.metrics)) ??
          null;

        if (latestRun) {
          applyRunJobSnapshot(latestRun, jobs);
        } else {
          setTrainingJobId('');
          setTrainingMetrics(null);
          setTrainingStatus('');
          setTrainingProgress(0);
          setTargetEpoch('');
          setResumeJobId('');
          setResumeEpoch('');
        }

        // Resume polling if an active job is running on page re-entry / project switch
        if (resumeActivePolling && activeJob) {
          const isTrainJob = isJobTrainingRun(activeJob);
          const actionKey =
            activeJob.engine === 'rvc-listen'
              ? 'listen'
              : activeJob.engine === 'rvc-export'
                ? 'export'
                : isTrainJob
                  ? 'train'
                  : 'prepare';
          const actionLabel =
            actionKey === 'train'
              ? 'RVC 训练'
              : actionKey === 'listen'
                ? '检查点试听'
                : actionKey === 'export'
                  ? '模型导出入库'
                  : '素材准备';
          setBusyAction(actionKey);
          setStatusMessage(activeJob.message || `已恢复正在进行的${actionLabel}监控…`);
          try {
            const done = await pollJobRef.current(activeJob.id, {
              intervalMs: 1000,
              label: actionLabel,
              resolveOnCancel: true,
              onUpdate: (j) => {
                if (activeProjectIdRef.current !== projectId) return;
                if (isTrainJob || isRunMetrics(j.metrics)) {
                  setTrainingJobId(j.id);
                  setTrainingStatus(j.status);
                  setTrainingProgress(j.progress);
                  if (isRunMetrics(j.metrics)) {
                    setTrainingMetrics(j.metrics);
                    if (j.metrics.checkpoints.length > 0) {
                      setTargetEpoch(j.metrics.checkpoints[j.metrics.checkpoints.length - 1]);
                    }
                  }
                }
                setStatusMessage(j.message || `${actionLabel}进行中 (${Math.round(j.progress)}%)…`);
              },
            });
            if (activeProjectIdRef.current !== projectId) return;
            if (isRunMetrics(done.metrics)) {
              applyRunJobSnapshot(done, jobs);
            } else if (isPrepareMetrics(done.metrics)) {
              const clips = done.metrics.clips;
              setPrepareJobId(done.id);
              setPreparedClips(clips);
              setSelectedClipIds(clips.filter((c) => c.score >= 50).map((c) => c.artifact_id));
            } else if (isListenMetrics(done.metrics)) {
              setListenResult(done.metrics);
            } else if (isExportMetrics(done.metrics)) {
              setExportResult(done.metrics);
              await refreshModels();
            }
            await proj.loadArtifacts(projectId);
            await loadProjectTrainingHistory(projectId, false);
            setStatusMessage(
              done.status === 'cancelled'
                ? '训练已安全停止，已保留的检查点可直接试听、入库或继续续训。'
                : '训练任务已完成！',
            );
          } catch (err) {
            if (!(err instanceof PollingAbortedError) && activeProjectIdRef.current === projectId) {
              setErrorMessage(err instanceof Error ? err.message : '恢复训练任务失败');
            }
          } finally {
            if (activeProjectIdRef.current === projectId) {
              setBusyAction(null);
            }
          }
        }
      } catch {
        // Ignore if backend has no training jobs yet
      }
    },
    [applyRunJobSnapshot, proj.loadArtifacts],
  );

  // Reset per-project state on project switch and restore active job polling
  useEffect(() => {
    poller.abortPolling();
    player.stop();
    setPrepareJobId('');
    setPreparedClips([]);
    setSelectedClipIds([]);
    setTrainingJobId('');
    setTrainingMetrics(null);
    setTrainingStatus('');
    setTrainingProgress(0);
    setResumeJobId('');
    setResumeEpoch('');
    setTargetEpoch('');
    setListenResult(null);
    setExportResult(null);
    setBusyAction(null);
    setErrorMessage('');
    setStatusMessage('');
    if (proj.selectedProject) {
      setExportName(`${proj.selectedProject.name} RVC 音色`);
    }
    void loadProjectTrainingHistory(proj.selectedProjectId, true);
  }, [proj.selectedProjectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const runHistoryEntries = useMemo(() => {
    const entries: Array<{ job: Job; metrics: TrainingMetrics }> = [];
    for (const job of historyJobs) {
      const m = job.metrics;
      if (isRunMetrics(m) && m.checkpoints.length > 0) {
        entries.push({ job, metrics: m });
      }
    }
    return entries;
  }, [historyJobs]);

  const availableCheckpoints = useMemo(() => {
    if (trainingJobId) {
      const matched = runHistoryEntries.find((entry) => entry.job.id === trainingJobId);
      if (matched) return matched.metrics.checkpoints;
    }
    return trainingMetrics?.checkpoints ?? [];
  }, [runHistoryEntries, trainingJobId, trainingMetrics]);

  const resumeCandidateCheckpoints = useMemo(() => {
    if (!resumeJobId) return [];
    const matched = runHistoryEntries.find((entry) => entry.job.id === resumeJobId);
    if (matched) return matched.metrics.checkpoints;
    if (resumeJobId === trainingJobId && trainingMetrics) return trainingMetrics.checkpoints;
    return [];
  }, [resumeJobId, runHistoryEntries, trainingJobId, trainingMetrics]);

  // Initialize default export voice name once project metadata loads
  useEffect(() => {
    if (proj.selectedProject?.name) {
      setExportName((cur) => cur || `${proj.selectedProject?.name} RVC 音色`);
    }
  }, [proj.selectedProject?.name]);

  const handleMultiUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingFiles(true);
    setErrorMessage('');
    setStatusMessage(`正在上传 ${files.length} 段训练干声素材…`);
    try {
      let pid = proj.selectedProjectId;
      const uploadedIds: string[] = [];
      for (const file of Array.from(files)) {
        if (!pid) {
          const created = await proj.createProject(file.name.replace(/\.[^.]+$/, '') || 'RVC 训练工程', 'song_conversion');
          pid = created.id;
        }
        const art = await studioApi.uploadReference(pid, file);
        uploadedIds.push(art.id);
      }
      if (pid) {
        await proj.loadArtifacts(pid);
        setSelectedRawIds((prev) => Array.from(new Set([...prev, ...uploadedIds])));
        setStatusMessage(`已成功上传 ${uploadedIds.length} 段录音素材。`);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '批量上传训练素材失败');
    } finally {
      setUploadingFiles(false);
    }
  };

  const handlePrepareDataset = async () => {
    const pid = proj.selectedProjectId;
    if (!pid) {
      setErrorMessage('请先创建或选择一个项目');
      return;
    }
    if (selectedRawIds.length === 0) {
      setErrorMessage('请至少勾选 1 段干声素材用于数据准备');
      return;
    }
    setBusyAction('prepare');
    setErrorMessage('');
    setStatusMessage('正在降噪切片并评估训练素材质量…');
    try {
      const job = await studioApi.startTrainingPrepare(pid, {
        artifact_ids: selectedRawIds,
        denoise,
        dereverb,
        min_silence_ms: minSilenceMs,
        max_clip_ms: maxClipMs,
      });
      const done = await poller.pollJob(job.id, {
        label: '素材准备',
        onUpdate: (j) => setStatusMessage(j.message || `素材准备中 (${Math.round(j.progress)}%)…`),
      });
      if (activeProjectIdRef.current !== pid) return;
      const clips = isPrepareMetrics(done.metrics) ? done.metrics.clips : [];
      setPrepareJobId(done.id);
      setPreparedClips(clips);
      setSelectedClipIds(clips.filter((c) => c.score >= 50).map((c) => c.artifact_id));
      await proj.loadArtifacts(pid);
      await loadProjectTrainingHistory(pid, false);
      setStatusMessage(`素材准备完成：共切片 ${clips.length} 段，已自动勾选 ${clips.filter((c) => c.score >= 50).length} 段高分片段。`);
    } catch (err) {
      if (!(err instanceof PollingAbortedError)) {
        setErrorMessage(err instanceof Error ? err.message : '训练素材准备失败');
      }
    } finally {
      if (activeProjectIdRef.current === pid) setBusyAction(null);
    }
  };

  const selectedResumeEntry = useMemo(
    () => runHistoryEntries.find((entry) => entry.job.id === resumeJobId) ?? null,
    [resumeJobId, runHistoryEntries],
  );

  const effectiveResumePrepareJobId =
    (typeof selectedResumeEntry?.metrics.prepare_job_id === 'string' &&
    selectedResumeEntry.metrics.prepare_job_id.trim()
      ? selectedResumeEntry.metrics.prepare_job_id.trim()
      : '') || prepareJobId;

  const effectiveResumeClipIds =
    selectedResumeEntry?.metrics.clip_ids && selectedResumeEntry.metrics.clip_ids.length > 0
      ? selectedResumeEntry.metrics.clip_ids
      : selectedClipIds;

  const handleStartTraining = async (useResume: boolean) => {
    const pid = proj.selectedProjectId;
    if (!pid) return;
    const runPrepareJobId = useResume ? effectiveResumePrepareJobId : prepareJobId;
    const runClipIds = useResume ? effectiveResumeClipIds : selectedClipIds;
    if (!runPrepareJobId) {
      setErrorMessage('请先完成第一步“数据准备与切片筛选”');
      return;
    }
    if (runClipIds.length === 0) {
      setErrorMessage('请至少勾选 1 个准备好的切片进入训练');
      return;
    }
    if (useResume && (!resumeJobId || resumeEpoch === '')) {
      setErrorMessage('请先选择要续训的历史任务和检查点 Epoch');
      return;
    }
    const targetEpochs =
      useResume && typeof resumeEpoch === 'number' ? Math.max(epochs, resumeEpoch + 1) : epochs;
    if (targetEpochs !== epochs) {
      setEpochs(targetEpochs);
    }

    setBusyAction('train');
    setErrorMessage('');
    setStatusMessage(
      useResume
        ? `正在从 Epoch ${resumeEpoch} 续训 RVC 模型至目标总轮次 ${targetEpochs}…`
        : '正在启动 RVC 音色训练…',
    );
    try {
      const job = await studioApi.startTrainingRun(pid, {
        prepare_job_id: runPrepareJobId,
        clip_ids: runClipIds,
        epochs: targetEpochs,
        batch_size: batchSize,
        save_every: saveEvery,
        learning_rate: learningRate,
        resume_job_id: useResume ? resumeJobId : null,
        resume_epoch: useResume && typeof resumeEpoch === 'number' ? resumeEpoch : null,
      });
      setTrainingJobId(job.id);
      setTrainingStatus(job.status);
      setTrainingProgress(job.progress);
      setTrainingMetrics(isRunMetrics(job.metrics) ? job.metrics : null);

      const done = await poller.pollJob(job.id, {
        intervalMs: 1000,
        label: 'RVC 训练',
        resolveOnCancel: true,
        onUpdate: (j) => {
          if (activeProjectIdRef.current !== pid) return;
          setTrainingStatus(j.status);
          setTrainingProgress(j.progress);
          if (isRunMetrics(j.metrics)) {
            setTrainingMetrics(j.metrics);
            if (j.metrics.checkpoints.length > 0) {
              setTargetEpoch(j.metrics.checkpoints[j.metrics.checkpoints.length - 1]);
            }
          }
          setStatusMessage(j.message || `训练进行中 (${Math.round(j.progress)}%)…`);
        },
      });
      if (activeProjectIdRef.current !== pid) return;
      applyRunJobSnapshot(done);
      await loadProjectTrainingHistory(pid, false);
      setStatusMessage(
        done.status === 'cancelled'
          ? '训练已安全停止，已保留的检查点可直接试听、入库或继续续训。'
          : 'RVC 音色训练完成！可选择任意检查点试听并导出入库。',
      );
    } catch (err) {
      if (!(err instanceof PollingAbortedError)) {
        setErrorMessage(err instanceof Error ? err.message : 'RVC 训练失败');
      }
    } finally {
      if (activeProjectIdRef.current === pid) setBusyAction(null);
    }
  };

  const handleStopTraining = async () => {
    try {
      setStatusMessage('正在请求停止训练并保存当前检查点…');
      await poller.cancelActiveJob();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '停止训练请求失败');
    }
  };

  const handleListenCheckpoint = async () => {
    const pid = proj.selectedProjectId;
    if (!pid || !trainingJobId || targetEpoch === '' || !listenSampleId) {
      setErrorMessage('请先选择训练任务、检查点 Epoch 与试听样本音频');
      return;
    }
    setBusyAction('listen');
    setErrorMessage('');
    setStatusMessage(`正在用 Epoch ${targetEpoch} 检查点生成试听样本…`);
    try {
      const job = await studioApi.startTrainingListen(pid, {
        training_job_id: trainingJobId,
        epoch: Number(targetEpoch),
        artifact_id: listenSampleId,
      });
      const done = await poller.pollJob(job.id, { label: '检查点试听' });
      if (activeProjectIdRef.current !== pid) return;
      if (isListenMetrics(done.metrics)) {
        setListenResult(done.metrics);
        setStatusMessage(`Epoch ${targetEpoch} 试听样本已生成。`);
        void player.togglePlayArtifact(done.metrics.audio_artifact_id);
      }
    } catch (err) {
      if (!(err instanceof PollingAbortedError)) {
        setErrorMessage(err instanceof Error ? err.message : '检查点试听失败');
      }
    } finally {
      if (activeProjectIdRef.current === pid) setBusyAction(null);
    }
  };

  const handleExportVoice = async () => {
    const pid = proj.selectedProjectId;
    if (!pid || !trainingJobId || targetEpoch === '') {
      setErrorMessage('请先选择训练任务和检查点 Epoch');
      return;
    }
    const cleanName = exportName.trim();
    if (!cleanName) {
      setErrorMessage('请输入要入库的音色名称');
      return;
    }
    setBusyAction('export');
    setErrorMessage('');
    setStatusMessage(`正在导出 Epoch ${targetEpoch} 为 RVC 模型并注册到音色库…`);
    try {
      const job = await studioApi.startTrainingExport(pid, {
        training_job_id: trainingJobId,
        epoch: Number(targetEpoch),
        name: cleanName,
      });
      const done = await poller.pollJob(job.id, { label: '模型导出入库' });
      if (activeProjectIdRef.current !== pid) return;
      if (isExportMetrics(done.metrics)) {
        setExportResult(done.metrics);
        await refreshModels();
        setStatusMessage(`音色「${cleanName}」已成功注册到音色库与工作台！`);
      }
    } catch (err) {
      if (!(err instanceof PollingAbortedError)) {
        setErrorMessage(err instanceof Error ? err.message : '导出音色模型失败');
      }
    } finally {
      if (activeProjectIdRef.current === pid) setBusyAction(null);
    }
  };

  const toggleRawId = (id: string) => {
    setSelectedRawIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleClipId = (id: string) => {
    setSelectedClipIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const estimatedCheckpointsCount = Math.max(1, Math.floor(epochs / Math.max(1, saveEvery)));
  const estimatedDiskGb = (estimatedCheckpointsCount * CHECKPOINT_ESTIMATE_GB).toFixed(1);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Clean Single-Line 40px Sub-Toolbar (scoped to current project) */}
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 26, padding: '0 8px', fontSize: 12, color: 'var(--text-primary)' }}
            disabled={busyAction !== null}
            onClick={() => navigate('/training')}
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
            title={proj.selectedProject?.name ?? projectId}
          >
            {proj.selectedProject?.name ?? '加载工程中…'}
          </span>
          <span className="chip mono">
            {trainingStatus ? `状态：${trainingStatus}` : '就绪'}
            {availableCheckpoints.length > 0 ? ` · ${availableCheckpoints.length} 断点` : ''}
          </span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
            {audioArtifacts.length} 段素材 · {preparedClips.length} 切片
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <label
            className="btn btn-primary"
            style={{ height: 27, fontSize: 12, cursor: uploadingFiles ? 'wait' : 'pointer' }}
          >
            <Upload size={13} /> {uploadingFiles ? '正在上传…' : '导入多段干声素材'}
            <input
              type="file"
              accept="audio/*"
              multiple
              style={{ display: 'none' }}
              disabled={uploadingFiles || busyAction !== null}
              onChange={(e) => {
                void handleMultiUpload(e.target.files);
                e.currentTarget.value = '';
              }}
            />
          </label>
          <button
            type="button"
            className="btn"
            style={{ height: 27, fontSize: 12 }}
            disabled={busyAction !== null}
            onClick={() => {
              void proj.loadArtifacts(projectId);
              void loadProjectTrainingHistory(projectId, true);
            }}
          >
            <RefreshCw size={13} /> 刷新
          </button>
        </div>
      </div>

      <div className="scroll-page">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 1400, width: '100%', margin: '0 auto' }}>
          {errorMessage && (
            <div
              className="studio-panel"
              style={{ padding: '10px 14px', borderColor: 'rgba(251,113,133,0.55)', color: '#fecdd3', fontSize: 13 }}
            >
              {errorMessage}
            </div>
          )}
          {statusMessage && (
            <div
              className="studio-panel"
              style={{
                padding: '10px 14px',
                borderColor: 'rgba(56,189,248,0.35)',
                color: '#bae6fd',
                fontSize: 13,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              {busyAction && <span className="spin-ring" style={{ width: 13, height: 13 }} />}
              <span>{statusMessage}</span>
            </div>
          )}

          {/* Stage 1: Import & Dataset Preparation */}
          <div className="studio-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>1. 训练素材导入与质量筛选</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                  勾选项目内的多段干声录音，执行自动降噪、静音切分与质量评分筛选。
                </div>
              </div>
              <button
                type="button"
                className="btn btn-accent"
                disabled={busyAction !== null || selectedRawIds.length === 0}
                onClick={() => void handlePrepareDataset()}
              >
                <CheckSquare size={14} /> 准备并评估素材 ({selectedRawIds.length})
              </button>
            </div>

            <div
              className="studio-well"
              style={{
                padding: '9px 12px',
                display: 'flex',
                alignItems: 'center',
                gap: 18,
                flexWrap: 'wrap',
              }}
            >
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={denoise} onChange={(e) => setDenoise(e.target.checked)} />
                自动降噪
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={dereverb} onChange={(e) => setDereverb(e.target.checked)} />
                去混响
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--text-secondary)' }}>
                静音切分 (ms)
                <input
                  type="number"
                  className="field-input mono"
                  style={{ width: 82, height: 26, fontSize: 12 }}
                  value={minSilenceMs}
                  min={0}
                  max={10000}
                  step={50}
                  onChange={(e) => setMinSilenceMs(Math.max(0, Number(e.target.value) || 300))}
                />
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--text-secondary)' }}>
                最长切片 (ms)
                <input
                  type="number"
                  className="field-input mono"
                  style={{ width: 92, height: 26, fontSize: 12 }}
                  value={maxClipMs}
                  min={350}
                  max={30000}
                  step={500}
                  onChange={(e) => setMaxClipMs(Math.max(350, Number(e.target.value) || 10000))}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.3fr)', gap: 14 }}>
              {/* Raw uploaded recordings */}
              <div className="studio-well" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                  <span style={{ fontWeight: 600 }}>原始录音素材 ({audioArtifacts.length})</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                      onClick={() => setSelectedRawIds(audioArtifacts.map((a) => a.id))}
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                      onClick={() => setSelectedRawIds([])}
                    >
                      清空
                    </button>
                  </div>
                </div>
                {audioArtifacts.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '16px 4px' }}>
                    尚未导入素材，请点击右上角“导入多段干声素材”上传 WAV/MP3/FLAC 干声。
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 230, overflowY: 'auto' }}>
                    {audioArtifacts.map((art) => {
                      const checked = selectedRawIds.includes(art.id);
                      const playing = player.playingId === art.id;
                      return (
                        <div
                          key={art.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            padding: '6px 8px',
                            borderRadius: 6,
                            background: checked ? 'rgba(56,189,248,0.09)' : 'rgba(255,255,255,0.02)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          <label style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, cursor: 'pointer', flex: 1 }}>
                            <input type="checkbox" checked={checked} onChange={() => toggleRawId(art.id)} />
                            <span style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {art.filename}
                            </span>
                            <span className="chip" style={{ fontSize: 10 }}>{art.kind}</span>
                          </label>
                          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {formatDurationMs(art.duration_ms)}
                          </span>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{ height: 24, padding: '0 8px' }}
                            onClick={() => void player.togglePlayArtifact(art.id)}
                          >
                            {playing ? <Square size={11} /> : <Play size={11} />}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Prepared & scored clips */}
              <div className="studio-well" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                  <span style={{ fontWeight: 600 }}>
                    已切分与评分片段 ({selectedClipIds.length}/{preparedClips.length})
                    {prepareJobId && <span className="mono" style={{ marginLeft: 8, color: 'var(--text-muted)', fontWeight: 400 }}>#{prepareJobId.slice(0, 8)}</span>}
                  </span>
                  {preparedClips.length > 0 && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                        onClick={() => setSelectedClipIds(preparedClips.map((c) => c.artifact_id))}
                      >
                        全选
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                        onClick={() => setSelectedClipIds(preparedClips.filter((c) => c.score >= 60).map((c) => c.artifact_id))}
                      >
                        仅选 ≥60 分
                      </button>
                    </div>
                  )}
                </div>
                {preparedClips.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '16px 4px' }}>
                    点击“准备并评估素材”后，此处将展示自动切分的训练片段、质量分及剔除建议原因。
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 230, overflowY: 'auto' }}>
                    {preparedClips.map((clip, idx) => {
                      const checked = selectedClipIds.includes(clip.artifact_id);
                      const playing = player.playingId === clip.artifact_id;
                      const scoreColor = clip.score >= 75 ? '#34d399' : clip.score >= 50 ? '#f5a623' : '#fb7185';
                      return (
                        <div
                          key={clip.artifact_id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            padding: '6px 8px',
                            borderRadius: 6,
                            background: checked ? 'rgba(52,211,153,0.08)' : 'rgba(255,255,255,0.02)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          <label style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, cursor: 'pointer', flex: 1 }}>
                            <input type="checkbox" checked={checked} onChange={() => toggleClipId(clip.artifact_id)} />
                            <span className="mono" style={{ fontSize: 11.5 }}>切片 #{idx + 1}</span>
                            <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              {formatDurationMs(clip.duration_ms)}
                            </span>
                            <span className="mono" style={{ fontSize: 11.5, fontWeight: 700, color: scoreColor }}>
                              {Math.round(clip.score)} 分
                            </span>
                            {clip.reasons.length > 0 && (
                              <span
                                style={{
                                  fontSize: 11,
                                  color: 'var(--text-secondary)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title={clip.reasons.join('；')}
                              >
                                {clip.reasons.join(' · ')}
                              </span>
                            )}
                          </label>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{ height: 24, padding: '0 8px' }}
                            onClick={() => void player.togglePlayArtifact(clip.artifact_id)}
                          >
                            {playing ? <Square size={11} /> : <Play size={11} />}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Stage 2: Training Run, Live Metrics & Resume */}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.3fr) minmax(0, 1fr)', gap: 16 }}>
            <div className="studio-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>2. 模型训练、显存与 Loss 监控</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                    配置超参数并启动 RVC 训练；可随时停止并从任意已保存检查点续训。
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {busyAction === 'train' ? (
                    <button type="button" className="btn btn-danger" onClick={() => void handleStopTraining()}>
                      <Square size={13} /> 停止训练
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busyAction !== null || !prepareJobId || selectedClipIds.length === 0}
                      onClick={() => void handleStartTraining(false)}
                    >
                      <Play size={13} /> 开始新训练
                    </button>
                  )}
                </div>
              </div>

              {/* Hyperparameters */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  总轮数 (Epochs)
                  <input
                    type="number"
                    className="field-input"
                    min={1}
                    max={20000}
                    value={epochs}
                    disabled={busyAction === 'train'}
                    onChange={(e) => setEpochs(Math.max(1, Number(e.target.value) || 10))}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  批大小 (Batch)
                  <input
                    type="number"
                    className="field-input"
                    min={1}
                    max={32}
                    value={batchSize}
                    disabled={busyAction === 'train'}
                    onChange={(e) => setBatchSize(Math.max(1, Number(e.target.value) || 2))}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  保存间隔 (Save Every)
                  <input
                    type="number"
                    className="field-input"
                    min={1}
                    max={20000}
                    value={saveEvery}
                    disabled={busyAction === 'train'}
                    onChange={(e) => setSaveEvery(Math.max(1, Number(e.target.value) || 1))}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  学习率 (LR)
                  <input
                    type="number"
                    className="field-input"
                    step={0.00005}
                    min={0.00001}
                    max={0.01}
                    value={learningRate}
                    disabled={busyAction === 'train'}
                    onChange={(e) => setLearningRate(Number(e.target.value) || 0.0001)}
                  />
                </label>
              </div>

              <div
                className="studio-well"
                style={{
                  padding: '8px 12px',
                  fontSize: 11.5,
                  color: '#fcd34d',
                  borderColor: 'rgba(245,166,35,0.35)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 6,
                }}
              >
                <span>磁盘提示：每个训练断点（检查点）约占用 {CHECKPOINT_ESTIMATE_GB} GB 磁盘空间，请合理设置保存间隔。</span>
                <span className="mono">
                  预计保存 {estimatedCheckpointsCount} 个断点 · 约 {estimatedDiskGb} GB
                </span>
              </div>

              {/* KPI Grid */}
              <div className="kv-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
                <div className="kv-box">
                  <div className="kv-k">当前进度</div>
                  <div className="kv-v mono">
                    {trainingMetrics ? `${trainingMetrics.epoch} / ${trainingMetrics.epochs}` : '--'}
                  </div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">最新 Loss</div>
                  <div className="kv-v mono" style={{ color: '#38bdf8' }}>
                    {trainingMetrics && trainingMetrics.losses.length > 0
                      ? trainingMetrics.losses[trainingMetrics.losses.length - 1].loss.toFixed(4)
                      : '--'}
                  </div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">显存占用</div>
                  <div className="kv-v mono" style={{ color: '#f5a623' }}>
                    {trainingMetrics?.vram_mb != null ? `${Math.round(trainingMetrics.vram_mb)} MB` : '--'}
                  </div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">预计剩余 (ETA)</div>
                  <div className="kv-v mono" style={{ color: '#34d399' }}>
                    {formatEta(trainingMetrics?.eta_seconds)}
                  </div>
                </div>
              </div>

              {/* Progress bar */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 4 }}>
                  <span style={{ color: 'var(--text-secondary)' }}>
                    训练任务 {trainingJobId ? `#${trainingJobId.slice(0, 8)}` : '未运行'} · {trainingStatus || 'idle'}
                  </span>
                  <span className="mono">{Math.round(trainingProgress)}%</span>
                </div>
                <div className="hair-bar">
                  <div className="hair-bar-fill" style={{ width: `${Math.min(100, Math.max(0, trainingProgress))}%` }} />
                </div>
              </div>

              {/* Loss Curve */}
              <LossCurveCanvas losses={trainingMetrics?.losses ?? []} />

              {/* Resume from checkpoint */}
              <div
                className="studio-well"
                style={{
                  padding: 12,
                  display: 'grid',
                  gridTemplateColumns: 'auto minmax(0, 1.4fr) minmax(0, 0.85fr) auto',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>检查点续训</span>
                <select
                  className="field-select"
                  style={{ height: 30, fontSize: 12 }}
                  value={resumeJobId}
                  disabled={busyAction === 'train'}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setResumeJobId(nextId);
                    const entry = runHistoryEntries.find((item) => item.job.id === nextId);
                    const ckpts = entry ? entry.metrics.checkpoints : [];
                    const nextCkpt = ckpts.length > 0 ? ckpts[ckpts.length - 1] : '';
                    setResumeEpoch(nextCkpt);
                    if (entry) {
                      restoreResumeSourceFromMetrics(entry.metrics, historyJobs, nextCkpt);
                    }
                  }}
                >
                  <option value="">选择历史训练任务</option>
                  {runHistoryEntries.map(({ job: j, metrics: m }) => (
                    <option key={j.id} value={j.id}>
                      #{j.id.slice(0, 8)} · {j.status} ({m.checkpoints.length} 断点，约 {(m.checkpoints.length * CHECKPOINT_ESTIMATE_GB).toFixed(1)} GB)
                    </option>
                  ))}
                </select>
                <select
                  className="field-select"
                  style={{ height: 30, fontSize: 12 }}
                  value={resumeEpoch}
                  disabled={busyAction === 'train' || resumeCandidateCheckpoints.length === 0}
                  onChange={(e) => {
                    const nextEp = e.target.value ? Number(e.target.value) : '';
                    setResumeEpoch(nextEp);
                    if (selectedResumeEntry && typeof nextEp === 'number') {
                      restoreResumeSourceFromMetrics(selectedResumeEntry.metrics, historyJobs, nextEp);
                    }
                  }}
                >
                  <option value="">选择 Epoch</option>
                  {resumeCandidateCheckpoints.map((ep) => (
                    <option key={ep} value={ep}>
                      Epoch {ep}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn"
                  disabled={
                    busyAction !== null ||
                    !resumeJobId ||
                    resumeEpoch === '' ||
                    !effectiveResumePrepareJobId ||
                    effectiveResumeClipIds.length === 0
                  }
                  onClick={() => void handleStartTraining(true)}
                >
                  <RotateCcw size={13} /> 从检查点续训
                </button>
              </div>
            </div>

            {/* Stage 3: Audition & Export to Voice Library */}
            <div className="studio-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>3. 检查点试听与导出入库</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                  挑选任意已保存的 Epoch 检查点进行试听对比，确认满意后导出 `.pth` / `.index` 并注册至音色库。
                </div>
              </div>

              <div className="studio-well" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  目标训练任务
                  <select
                    className="field-select"
                    value={trainingJobId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setTrainingJobId(nextId);
                      const entry = runHistoryEntries.find((item) => item.job.id === nextId);
                      if (entry) {
                        setTrainingMetrics(entry.metrics);
                        setTrainingStatus(entry.job.status);
                        setTrainingProgress(entry.job.progress);
                        const ckpts = entry.metrics.checkpoints;
                        setTargetEpoch(ckpts.length > 0 ? ckpts[ckpts.length - 1] : '');
                      }
                    }}
                  >
                    <option value="">请先运行训练</option>
                    {runHistoryEntries.map(({ job: j }) => (
                      <option key={j.id} value={j.id}>
                        #{j.id.slice(0, 8)} · {j.status}
                      </option>
                    ))}
                  </select>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  检查点 Epoch ({availableCheckpoints.length} 个可用，约 {(availableCheckpoints.length * CHECKPOINT_ESTIMATE_GB).toFixed(1)} GB，每个约 {CHECKPOINT_ESTIMATE_GB} GB)
                  <select
                    className="field-select"
                    value={targetEpoch}
                    disabled={availableCheckpoints.length === 0}
                    onChange={(e) => setTargetEpoch(e.target.value ? Number(e.target.value) : '')}
                  >
                    <option value="">暂无已保存检查点</option>
                    {availableCheckpoints.map((ep) => (
                      <option key={ep} value={ep}>
                        Epoch {ep} (~{CHECKPOINT_ESTIMATE_GB} GB)
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Audition section */}
              <div className="studio-well" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Headphones size={14} color="#38bdf8" /> 检查点试听
                </div>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  试听源音频
                  <select
                    className="field-select"
                    value={listenSampleId}
                    onChange={(e) => setListenSampleId(e.target.value)}
                  >
                    {audioArtifacts.length === 0 ? (
                      <option value="">暂无可用音频</option>
                    ) : (
                      audioArtifacts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.filename} ({a.kind})
                        </option>
                      ))
                    )}
                  </select>
                </label>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-accent"
                    disabled={busyAction !== null || !trainingJobId || targetEpoch === '' || !listenSampleId}
                    onClick={() => void handleListenCheckpoint()}
                  >
                    <Play size={13} /> 生成检查点试听
                  </button>
                  {listenResult && (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => void player.togglePlayArtifact(listenResult.audio_artifact_id)}
                      >
                        {player.playingId === listenResult.audio_artifact_id ? <Square size={12} /> : <Play size={12} />}
                        {player.playingId === listenResult.audio_artifact_id ? '停止' : '播放结果'}
                      </button>
                      <a
                        className="btn btn-ghost"
                        href={studioApi.artifactDownloadUrl(listenResult.audio_artifact_id)}
                        download
                      >
                        <Download size={12} />
                      </a>
                    </>
                  )}
                </div>
              </div>

              {/* Export & register section */}
              <div className="studio-well" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <PackageCheck size={14} color="#34d399" /> 导出模型并注册至音色库
                </div>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  注册音色名称
                  <input
                    className="field-input"
                    value={exportName}
                    placeholder="例如：我的清亮女声 v1"
                    onChange={(e) => setExportName(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busyAction !== null || !trainingJobId || targetEpoch === '' || !exportName.trim()}
                  onClick={() => void handleExportVoice()}
                >
                  <PackageCheck size={14} /> 导出并入库
                </button>

                {exportResult && (
                  <div
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      border: '1px solid rgba(52,211,153,0.45)',
                      background: 'rgba(52,211,153,0.08)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      fontSize: 12,
                    }}
                  >
                    <div style={{ fontWeight: 600, color: '#6ee7b7' }}>
                      已入库 · 模型 ID: <span className="mono">{exportResult.voice_model_id}</span>
                    </div>
                    {exportResult.index_model_id && (
                      <div style={{ color: 'var(--text-secondary)' }}>
                        索引 ID: <span className="mono">{exportResult.index_model_id}</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <a
                        className="btn"
                        style={{ height: 26, fontSize: 11.5 }}
                        href={studioApi.artifactDownloadUrl(exportResult.pth_artifact_id)}
                        download
                      >
                        <Download size={12} /> 下载 .pth
                      </a>
                      {exportResult.index_artifact_id && (
                        <a
                          className="btn"
                          style={{ height: 26, fontSize: 11.5 }}
                          href={studioApi.artifactDownloadUrl(exportResult.index_artifact_id)}
                          download
                        >
                          <Download size={12} /> 下载 .index
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() => navigate('/voices')}
                      >
                        前往音色库查看
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() => navigate('/projects')}
                      >
                        去工作台翻唱
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const TrainingPage: React.FC = () => {
  const { projectId } = useParams<{ projectId?: string }>();

  if (!projectId) {
    return (
      <StudioProjectListView
        title="RVC 音色训练中心"
        subtitle="点选工程进入素材筛选、RVC 训练监控、断点续训与模型入库"
        basePath="/training"
        defaultCreateMode="song_conversion"
        createPlaceholder="RVC 训练工程"
        createButtonLabel="新建训练工程"
        emptyTitle="还没有 RVC 训练工程"
        emptyDescription="新建训练工程并导入多段干声录音，即可自动清洗切片、监控 Loss 与显存并导出入库专属音色。"
        preferredModes={['song_conversion']}
      />
    );
  }

  return <TrainingWorkspace key={projectId} projectId={projectId} />;
};
