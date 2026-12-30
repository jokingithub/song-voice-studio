import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  FileText,
  Film,
  Languages,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Square,
  Subtitles,
  Upload,
} from 'lucide-react';
import { studioApi } from '@/api/client';
import { StudioProjectListView } from '@/components/studio/StudioProjectListView';
import { PollingAbortedError, useJobPoller } from '@/hooks/useJobPoller';
import { useReferenceVault } from '@/hooks/useReferenceVault';
import { useSingleAudioPlayer } from '@/hooks/useSingleAudioPlayer';
import { useStudioProjectSelector } from '@/hooks/useStudioProjectSelector';
import type {
  ReferenceVaultItem,
  ScriptLine,
  ScriptRenderResult,
  ScriptRole,
  ScriptState,
  ScriptSynthesizeResult,
  ScriptTranslateResult,
  TranscriptionResult,
  VideoUploadResult,
} from '@/types/api';
import { consumeScriptLinesHandoff } from '@/utils/studioHandoff';
import {
  isEligibleRoleArtifact,
  MAX_ROLE_PROMPT_DURATION_MS,
  RoleEditorSection,
} from '../components/RoleEditorSection';
import { ScriptLinesTable } from '../components/ScriptLinesTable';

const EMPTY_SCRIPT: ScriptState = {
  revision: 0,
  lines: [],
  roles: [],
  video_artifact_id: null,
  background_artifact_id: null,
};

function isVideoUploadResult(m: unknown): m is VideoUploadResult {
  if (!m || typeof m !== 'object') return false;
  const c = m as Record<string, unknown>;
  return (
    typeof c.video_artifact_id === 'string' &&
    typeof c.dialogue_artifact_id === 'string' &&
    typeof c.background_artifact_id === 'string'
  );
}

function isTranscriptionResult(m: unknown): m is TranscriptionResult {
  return Boolean(m && typeof m === 'object' && Array.isArray((m as { segments?: unknown }).segments));
}

function isScriptTranslateResult(m: unknown): m is ScriptTranslateResult {
  return Boolean(m && typeof m === 'object' && Array.isArray((m as { lines?: unknown }).lines));
}

function isScriptSynthesizeResult(m: unknown): m is ScriptSynthesizeResult {
  if (!m || typeof m !== 'object') return false;
  const c = m as Record<string, unknown>;
  return typeof c.audio_artifact_id === 'string' && typeof c.line_id === 'string';
}

function isScriptRenderResult(m: unknown): m is ScriptRenderResult {
  if (!m || typeof m !== 'object') return false;
  const c = m as Record<string, unknown>;
  return typeof c.audio_artifact_id === 'string';
}

function ensureRolesForLines(roles: ScriptRole[], lines: ScriptLine[], defaultPromptId: string): ScriptRole[] {
  const existing = new Set(roles.map((r) => r.name));
  const additions: ScriptRole[] = [];
  for (const l of lines) {
    const spk = (l.speaker || '').trim();
    if (spk && !existing.has(spk)) {
      existing.add(spk);
      additions.push({
        name: spk,
        prompt_artifact_id: defaultPromptId,
        prompt_text: '',
        instruction: '',
        speed: 1,
      });
    }
  }
  return additions.length > 0 ? [...roles, ...additions] : roles;
}

const VideoDubbingWorkspace: React.FC<{ projectId: string }> = ({ projectId }) => {
  const navigate = useNavigate();
  const proj = useStudioProjectSelector('text_dubbing', projectId);
  const { items: vaultRefs } = useReferenceVault();
  const player = useSingleAudioPlayer();
  const poller = useJobPoller();

  const activeProjectIdRef = useRef(projectId);
  activeProjectIdRef.current = projectId;
  const handoffCheckedRef = useRef(false);

  const [script, setScript] = useState<ScriptState>(EMPTY_SCRIPT);
  const scriptRef = useRef<ScriptState>(EMPTY_SCRIPT);
  scriptRef.current = script;

  const [dirty, setDirty] = useState(false);
  const [loadingScript, setLoadingScript] = useState(false);
  const [copyingVaultRoleIndex, setCopyingVaultRoleIndex] = useState<number | null>(null);

  // Import preview
  const [importText, setImportText] = useState('');
  const [importPreviewLines, setImportPreviewLines] = useState<ScriptLine[] | null>(null);

  // Video upload & dialogue transcription
  const [videoInfo, setVideoInfo] = useState<VideoUploadResult | null>(null);
  const [transcribeSpeakers, setTranscribeSpeakers] = useState(2);
  const [transcribePreviewLines, setTranscribePreviewLines] = useState<ScriptLine[] | null>(null);

  // Translate / polish preview
  const [targetLanguage, setTargetLanguage] = useState<'en' | 'zh'>('en');
  const [polishText, setPolishText] = useState(true);
  const [translatePreviewLines, setTranslatePreviewLines] = useState<ScriptLine[] | null>(null);

  // Per-line synthesis & overruns
  const [synthesizingLineId, setSynthesizingLineId] = useState<string | null>(null);
  const [overrunByLineId, setOverrunByLineId] = useState<Record<string, number>>({});

  // Render controls & results
  const [includeVideo, setIncludeVideo] = useState(false);
  const [alignDuration, setAlignDuration] = useState(true);
  const [backgroundGainDb, setBackgroundGainDb] = useState(0);
  const [renderResult, setRenderResult] = useState<ScriptRenderResult | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const allProjectAudioArtifacts = useMemo(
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

  const eligibleProjectArtifacts = useMemo(
    () => allProjectAudioArtifacts.filter(isEligibleRoleArtifact),
    [allProjectAudioArtifacts],
  );

  const ineligibleProjectCount = allProjectAudioArtifacts.length - eligibleProjectArtifacts.length;
  const eligibleArtifactIdsRef = useRef<Set<string>>(new Set());
  eligibleArtifactIdsRef.current = new Set(eligibleProjectArtifacts.map((a) => a.id));

  const defaultPromptId = eligibleProjectArtifacts[0]?.id ?? '';

  // Consume optional transcription handoff from Audio Lab for this project
  useEffect(() => {
    if (handoffCheckedRef.current) return;
    handoffCheckedRef.current = true;
    const handoff = consumeScriptLinesHandoff();
    if (!handoff) return;
    if (handoff.projectId && handoff.projectId !== projectId) return;
    if (handoff.lines.length > 0) {
      setImportPreviewLines(handoff.lines);
      setStatusMessage(`已从声音实验室带入 ${handoff.lines.length} 条转写台词，请在下方确认写入台本。`);
    }
  }, [projectId]);

  const loadProjectScript = useCallback(async (projectId: string) => {
    if (!projectId) {
      setScript(EMPTY_SCRIPT);
      setVideoInfo(null);
      setDirty(false);
      return;
    }
    setLoadingScript(true);
    setErrorMessage('');
    try {
      const data = await studioApi.getScript(projectId);
      if (activeProjectIdRef.current !== projectId) return;
      setScript(data);
      setDirty(false);
      setIncludeVideo(Boolean(data.video_artifact_id));

      // Restore dialogue_artifact_id & video separation info from recent video jobs when re-opening
      if (data.video_artifact_id) {
        try {
          const videoJobs = await studioApi.listProjectJobs(projectId, 'video', 15);
          if (activeProjectIdRef.current !== projectId) return;
          const exact = videoJobs.find(
            (j) =>
              j.status === 'completed' &&
              isVideoUploadResult(j.metrics) &&
              j.metrics.video_artifact_id === data.video_artifact_id,
          );
          const fallback = videoJobs.find((j) => j.status === 'completed' && isVideoUploadResult(j.metrics));
          const matched = exact ?? fallback;
          if (matched && isVideoUploadResult(matched.metrics)) {
            setVideoInfo(matched.metrics);
          } else {
            setVideoInfo(null);
          }
        } catch {
          if (activeProjectIdRef.current === projectId) setVideoInfo(null);
        }
      } else {
        setVideoInfo(null);
      }
    } catch (err) {
      if (activeProjectIdRef.current === projectId) {
        setScript(EMPTY_SCRIPT);
        setVideoInfo(null);
        setDirty(false);
        setErrorMessage(err instanceof Error ? err.message : '读取配音台本失败');
      }
    } finally {
      if (activeProjectIdRef.current === projectId) setLoadingScript(false);
    }
  }, []);

  useEffect(() => {
    poller.abortPolling();
    player.stop();
    setVideoInfo(null);
    setTranscribePreviewLines(null);
    setTranslatePreviewLines(null);
    setRenderResult(null);
    setOverrunByLineId({});
    setSynthesizingLineId(null);
    setBusyAction(null);
    void loadProjectScript(proj.selectedProjectId);
  }, [proj.selectedProjectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveScriptState = useCallback(
    async (
      projectId: string,
      stateToSave: ScriptState,
      extraValidArtifactIds: string[] = [],
    ): Promise<{ saved: ScriptState; skippedRoleCount: number }> => {
      const validIds = new Set([...eligibleArtifactIdsRef.current, ...extraValidArtifactIds]);
      const validRoles: ScriptRole[] = [];
      const draftUnboundRoles: ScriptRole[] = [];

      for (const role of stateToSave.roles) {
        const cleanName = role.name.trim();
        const promptId = (role.prompt_artifact_id || '').trim();
        if (cleanName && promptId && validIds.has(promptId)) {
          validRoles.push({ ...role, name: cleanName, prompt_artifact_id: promptId });
        } else {
          draftUnboundRoles.push(role);
        }
      }

      const payload: ScriptState = {
        ...stateToSave,
        roles: validRoles,
      };
      const saved = await studioApi.putScript(projectId, payload);

      // Keep local draft unbound roles visible in UI while reflecting backend's new revision & saved lines/roles
      const mergedRoles = [...saved.roles];
      const savedNames = new Set(saved.roles.map((r) => r.name));
      for (const draft of draftUnboundRoles) {
        if (!savedNames.has(draft.name.trim())) {
          mergedRoles.push(draft);
        }
      }

      if (activeProjectIdRef.current === projectId) {
        setScript({
          ...saved,
          roles: mergedRoles,
        });
        setDirty(false);
      }
      return { saved, skippedRoleCount: draftUnboundRoles.length };
    },
    [],
  );

  const handleSaveManual = async () => {
    const pid = proj.selectedProjectId;
    if (!pid) return;
    setBusyAction('save');
    setErrorMessage('');
    try {
      const { saved, skippedRoleCount } = await saveScriptState(pid, scriptRef.current);
      setStatusMessage(
        skippedRoleCount > 0
          ? `台词已保存（Revision #${saved.revision}）；${skippedRoleCount} 个尚未绑定本项目 ≤30s 参考音的角色仅本地保留，暂未提交。`
          : `台本已保存（Revision #${saved.revision}）。`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '保存台本失败');
    } finally {
      if (activeProjectIdRef.current === pid) setBusyAction(null);
    }
  };

  const handleUploadRoleReference = async (roleIndex: number, file: File) => {
    setErrorMessage('');
    try {
      const res = await proj.uploadAudioToProject(file, 'reference');
      const dur = res.artifact.duration_ms;
      if (dur == null || dur <= 0 || dur > MAX_ROLE_PROMPT_DURATION_MS) {
        setErrorMessage(
          `参考音频「${file.name}」时长为 ${dur != null ? `${(dur / 1000).toFixed(1)}s` : '未知'}，角色绑定仅允许 ≤ 30 秒的有效音频，请裁剪后再绑定。`,
        );
        return;
      }
      setScript((prev) => ({
        ...prev,
        roles: prev.roles.map((r, i) => (i === roleIndex ? { ...r, prompt_artifact_id: res.artifact.id } : r)),
      }));
      setDirty(true);
      setStatusMessage(`已为角色上传 ≤30s 参考音频：${file.name}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '上传角色参考音失败');
    }
  };

  const handleCopyVaultReferenceToRole = async (roleIndex: number, vaultItem: ReferenceVaultItem) => {
    setCopyingVaultRoleIndex(roleIndex);
    setErrorMessage('');
    setStatusMessage(`正在将音色库参考「${vaultItem.display_name || vaultItem.filename}」复制到当前项目…`);
    try {
      const resp = await fetch(studioApi.artifactDownloadUrl(vaultItem.artifact_id));
      if (!resp.ok) throw new Error('下载音色库参考音频失败');
      const blob = await resp.blob();
      const filename = vaultItem.filename || `${vaultItem.display_name || 'reference'}.wav`;
      const file = new File([blob], filename, { type: blob.type || 'audio/wav' });
      const res = await proj.uploadAudioToProject(file, 'reference');
      const dur = res.artifact.duration_ms;
      if (dur == null || dur <= 0 || dur > MAX_ROLE_PROMPT_DURATION_MS) {
        setErrorMessage(
          `复制后的参考音频时长为 ${dur != null ? `${(dur / 1000).toFixed(1)}s` : '未知'}，超过 30 秒上限，无法绑定给角色。`,
        );
        return;
      }
      setScript((prev) => ({
        ...prev,
        roles: prev.roles.map((r, i) =>
          i === roleIndex
            ? {
                ...r,
                prompt_artifact_id: res.artifact.id,
                prompt_text: !r.prompt_text && vaultItem.prompt_text ? vaultItem.prompt_text : r.prompt_text,
              }
            : r,
        ),
      }));
      setDirty(true);
      setStatusMessage(`已复制「${vaultItem.display_name || filename}」到本项目并绑定角色。`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '复制音色库参考音频失败');
    } finally {
      setCopyingVaultRoleIndex(null);
    }
  };

  const handleParseImport = async () => {
    let pid = proj.selectedProjectId;
    if (!importText.trim()) {
      setErrorMessage('请先粘贴台本/SRT 内容或选择字幕文件');
      return;
    }
    setBusyAction('import');
    setErrorMessage('');
    try {
      if (!pid) {
        const created = await proj.createProject('台本配音工程', 'text_dubbing');
        pid = created.id;
      }
      const res = await studioApi.importScript(pid, importText);
      if (activeProjectIdRef.current !== pid) return;
      setImportPreviewLines(res.lines ?? []);
      setStatusMessage(`解析成功：共识别 ${res.lines?.length ?? 0} 条台词，请预览并确认应用。`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '解析导入文本失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyLines = async (incoming: ScriptLine[], mode: 'replace' | 'append') => {
    const pid = proj.selectedProjectId;
    if (!pid) return;
    const current = scriptRef.current;
    const mergedLines = mode === 'replace' ? incoming : [...current.lines, ...incoming];
    const nextRoles = ensureRolesForLines(current.roles, mergedLines, defaultPromptId);
    const nextScript: ScriptState = {
      ...current,
      lines: mergedLines,
      roles: nextRoles,
    };
    setBusyAction('save');
    setErrorMessage('');
    try {
      const { saved, skippedRoleCount } = await saveScriptState(pid, nextScript);
      setImportPreviewLines(null);
      setTranscribePreviewLines(null);
      setStatusMessage(
        skippedRoleCount > 0
          ? `已将 ${incoming.length} 条台词写入并保存（Revision #${saved.revision}）；待绑定角色参考音后再合成。`
          : `已将 ${incoming.length} 条台词写入台本并保存（Revision #${saved.revision}）。`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '应用台词失败');
    } finally {
      if (activeProjectIdRef.current === pid) setBusyAction(null);
    }
  };

  const handleUploadVideo = async (file: File | undefined) => {
    if (!file) return;
    setBusyAction('video');
    setErrorMessage('');
    setStatusMessage(`正在上传视频「${file.name}」并分离人声对白与背景音轨…`);
    try {
      let pid = proj.selectedProjectId;
      if (!pid) {
        const created = await proj.createProject(file.name.replace(/\.[^.]+$/, '') || '视频翻译工程', 'text_dubbing');
        pid = created.id;
      }
      const job = await studioApi.uploadVideo(pid, file);
      const done = await poller.pollJob(job.id, {
        label: '视频导入与音轨分离',
        onUpdate: (j) => setStatusMessage(j.message || `视频处理中 (${Math.round(j.progress)}%)…`),
      });
      if (activeProjectIdRef.current !== pid) return;
      if (isVideoUploadResult(done.metrics)) {
        const metrics = done.metrics;
        setVideoInfo(metrics);
        // Preserve ALL local unsaved edits (lines, roles) while attaching video & background artifacts
        const currentLocal = scriptRef.current;
        const mergedState: ScriptState = {
          ...currentLocal,
          video_artifact_id: metrics.video_artifact_id,
          background_artifact_id: metrics.background_artifact_id,
        };
        const { saved } = await saveScriptState(pid, mergedState);
        setIncludeVideo(true);
        await proj.loadArtifacts(pid);
        setStatusMessage(
          `视频音轨分离完成（时长 ${(metrics.duration_ms / 1000).toFixed(1)}s），已保留本地台本编辑并绑定背景轨（Revision #${saved.revision}）。可点击“转写对白轨”生成台本。`,
        );
      }
    } catch (err) {
      if (!(err instanceof PollingAbortedError)) {
        setErrorMessage(err instanceof Error ? err.message : '视频上传分离失败');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleTranscribeDialogue = async () => {
    const pid = proj.selectedProjectId;
    const dialogueId = videoInfo?.dialogue_artifact_id;
    if (!pid || !dialogueId) {
      setErrorMessage('请先上传视频并完成人声对白分离');
      return;
    }
    setBusyAction('transcribe');
    setErrorMessage('');
    setStatusMessage('正在对分离出的对白人声轨执行本地转写与说话人分段…');
    try {
      const job = await studioApi.startTranscription(pid, {
        artifact_id: dialogueId,
        speakers: transcribeSpeakers,
      });
      const done = await poller.pollJob(job.id, { label: '对白转写' });
      if (activeProjectIdRef.current !== pid) return;
      const segments = isTranscriptionResult(done.metrics) ? done.metrics.segments : [];
      setTranscribePreviewLines(segments);
      setStatusMessage(`对白转写完成：识别 ${segments.length} 句，请确认写入台本。`);
    } catch (err) {
      if (!(err instanceof PollingAbortedError)) {
        setErrorMessage(err instanceof Error ? err.message : '对白转写失败');
      }
    } finally {
      if (activeProjectIdRef.current === pid) setBusyAction(null);
    }
  };

  const handleTranslate = async () => {
    const pid = proj.selectedProjectId;
    if (!pid || script.lines.length === 0) {
      setErrorMessage('当前台本没有可翻译的台词行');
      return;
    }
    setBusyAction('translate');
    setErrorMessage('');
    setStatusMessage(`正在执行${targetLanguage === 'en' ? '英译' : '中译'}${polishText ? '并润色' : ''}…`);
    try {
      const job = await studioApi.startScriptTranslate(pid, {
        lines: script.lines,
        target_language: targetLanguage,
        polish: polishText,
      });
      const done = await poller.pollJob(job.id, { label: '台本翻译润色' });
      if (activeProjectIdRef.current !== pid) return;
      const lines = isScriptTranslateResult(done.metrics) ? done.metrics.lines : [];
      setTranslatePreviewLines(lines);
      setStatusMessage('翻译与润色预览已生成，请核对后点击“确认应用译文”。');
    } catch (err) {
      if (!(err instanceof PollingAbortedError)) {
        setErrorMessage(err instanceof Error ? err.message : '台本翻译失败');
      }
    } finally {
      if (activeProjectIdRef.current === pid) setBusyAction(null);
    }
  };

  const handleApplyTranslation = async () => {
    const pid = proj.selectedProjectId;
    if (!pid || !translatePreviewLines) return;
    setBusyAction('save');
    setErrorMessage('');
    try {
      const current = scriptRef.current;
      const byId = new Map(translatePreviewLines.map((l) => [l.id, l]));
      const nextLines = current.lines.map((l) => {
        const matched = byId.get(l.id);
        return matched ? { ...l, translation: matched.translation ?? l.translation } : l;
      });
      const { saved } = await saveScriptState(pid, { ...current, lines: nextLines });
      setTranslatePreviewLines(null);
      setStatusMessage(`译文已应用并保存（Revision #${saved.revision}）。`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '保存译文失败');
    } finally {
      if (activeProjectIdRef.current === pid) setBusyAction(null);
    }
  };

  const handleSynthesizeLine = async (lineId: string) => {
    const pid = proj.selectedProjectId;
    if (!pid) return;
    const current = scriptRef.current;
    const line = current.lines.find((l) => l.id === lineId);
    if (!line) return;
    const role = current.roles.find((r) => r.name.trim() === line.speaker.trim());
    if (!role || !role.prompt_artifact_id || !eligibleArtifactIdsRef.current.has(role.prompt_artifact_id)) {
      setErrorMessage(
        `请先在角色配置中为说话人「${line.speaker || '未命名'}」绑定本项目 ≤ 30 秒的有效参考音频（或从其他项目音色库复制到本项目）`,
      );
      return;
    }

    setBusyAction('synth');
    setSynthesizingLineId(lineId);
    setErrorMessage('');
    setStatusMessage(`正在为「${line.speaker}」合成单句配音…`);
    try {
      const synced = dirty ? (await saveScriptState(pid, current)).saved : current;
      const job = await studioApi.startScriptSynthesize(pid, {
        revision: synced.revision,
        line_id: lineId,
      });
      const done = await poller.pollJob(job.id, { label: '单句配音合成' });
      if (activeProjectIdRef.current !== pid) return;
      if (isScriptSynthesizeResult(done.metrics)) {
        const res = done.metrics;
        setOverrunByLineId((prev) => ({ ...prev, [lineId]: res.overrun_ms ?? 0 }));
        const latestLocal = scriptRef.current;
        const nextLines = latestLocal.lines.map((l) => {
          if (l.id !== lineId) return l;
          const prevVersions = l.versions ?? [];
          const nextVersions = prevVersions.includes(res.audio_artifact_id)
            ? prevVersions
            : [...prevVersions, res.audio_artifact_id];
          return {
            ...l,
            versions: nextVersions,
            selected_artifact_id: res.audio_artifact_id,
          };
        });
        const { saved } = await saveScriptState(pid, {
          ...latestLocal,
          revision: synced.revision,
          lines: nextLines,
        });
        setStatusMessage(
          res.overrun_ms > 0
            ? `单句配音完成（时长 ${(res.duration_ms / 1000).toFixed(2)}s，超出时间槽 +${Math.round(res.overrun_ms)} ms），已保存至 Revision #${saved.revision}。`
            : `单句配音完成（时长 ${(res.duration_ms / 1000).toFixed(2)}s），已保存至 Revision #${saved.revision}。`,
        );
        void player.togglePlayArtifact(res.audio_artifact_id);
      }
    } catch (err) {
      if (!(err instanceof PollingAbortedError)) {
        setErrorMessage(err instanceof Error ? err.message : '单句配音合成失败');
      }
    } finally {
      if (activeProjectIdRef.current === pid) {
        setSynthesizingLineId(null);
        setBusyAction(null);
      }
    }
  };

  const handleSelectLineVersion = (lineId: string, artifactId: string) => {
    setScript((prev) => ({
      ...prev,
      lines: prev.lines.map((l) => (l.id === lineId ? { ...l, selected_artifact_id: artifactId } : l)),
    }));
    setDirty(true);
  };

  const handleExportSrt = async () => {
    const pid = proj.selectedProjectId;
    if (!pid || script.lines.length === 0) {
      setErrorMessage('请先添加或导入台词后再导出 SRT');
      return;
    }
    setErrorMessage('');
    try {
      const blob = await studioApi.exportSubtitlesSrt(pid, script.lines);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${proj.selectedProject?.name || 'subtitles'}.srt`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMessage('SRT 字幕文件已导出。');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '导出 SRT 字幕失败');
    }
  };

  const handleRenderFinal = async () => {
    const pid = proj.selectedProjectId;
    if (!pid || script.lines.length === 0) {
      setErrorMessage('请先准备台本并至少合成部分台词');
      return;
    }
    setBusyAction('render');
    setErrorMessage('');
    setStatusMessage(includeVideo ? '正在按时间轴对齐配音、混合背景轨并封装最终视频…' : '正在合成完整配音成品音轨与字幕…');
    try {
      const current = scriptRef.current;
      const synced = dirty ? (await saveScriptState(pid, current)).saved : current;
      const job = await studioApi.startScriptRender(pid, {
        revision: synced.revision,
        include_video: includeVideo && Boolean(synced.video_artifact_id),
        align: alignDuration,
        background_gain_db: backgroundGainDb,
      });
      const done = await poller.pollJob(job.id, {
        label: '成片合成渲染',
        onUpdate: (j) => setStatusMessage(j.message || `成片渲染中 (${Math.round(j.progress)}%)…`),
      });
      if (activeProjectIdRef.current !== pid) return;
      if (isScriptRenderResult(done.metrics)) {
        const res = done.metrics;
        setRenderResult(res);
        if (res.overruns && res.overruns.length > 0) {
          const map: Record<string, number> = {};
          for (const item of res.overruns) map[item.line_id] = item.overrun_ms;
          setOverrunByLineId((prev) => ({ ...prev, ...map }));
        }
        await proj.loadArtifacts(pid);
        setStatusMessage(
          res.overruns && res.overruns.length > 0
            ? `成片渲染完成，但有 ${res.overruns.length} 句存在时长溢出提示，请留意核对。`
            : '成片渲染完成！可直接在线预览或下载音频、视频与 SRT 字幕。',
        );
      }
    } catch (err) {
      if (!(err instanceof PollingAbortedError)) {
        setErrorMessage(err instanceof Error ? err.message : '成片渲染失败');
      }
    } finally {
      if (activeProjectIdRef.current === pid) setBusyAction(null);
    }
  };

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
            onClick={() => navigate('/video')}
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
          <span className="mono chip">
            Rev #{script.revision} {dirty ? '· 未保存' : '· 已同步'}
          </span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
            {script.lines.length} 句 · {script.roles.length} 角色
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 27, fontSize: 12 }}
            disabled={busyAction !== null || !proj.selectedProjectId || loadingScript}
            onClick={() => void handleSaveManual()}
          >
            <Save size={13} /> 保存台本
          </button>
          <button
            type="button"
            className="btn"
            style={{ height: 27, fontSize: 12 }}
            disabled={busyAction !== null || script.lines.length === 0}
            onClick={() => void handleExportSrt()}
          >
            <Subtitles size={13} /> 导出 SRT
          </button>
          <button
            type="button"
            className="btn"
            style={{ height: 27, fontSize: 12 }}
            disabled={busyAction !== null}
            onClick={() => void loadProjectScript(projectId)}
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

          {/* Top Row: Video Import + Script/SRT Import + Translate */}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 16 }}>
            {/* Video Upload & Dialogue/Background Separation */}
            <div className="studio-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 14 }}>
                  <Film size={15} color="#38bdf8" /> 视频导入与人声/背景分离
                </div>
                <label className="btn btn-accent" style={{ cursor: busyAction ? 'not-allowed' : 'pointer' }}>
                  <Upload size={13} /> 上传 MP4 / MKV
                  <input
                    type="file"
                    accept="video/mp4,video/x-matroska,.mp4,.mkv"
                    style={{ display: 'none' }}
                    disabled={busyAction !== null}
                    onChange={(e) => {
                      void handleUploadVideo(e.target.files?.[0]);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
              </div>

              <div className="studio-well" style={{ padding: 10, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <span>
                    已绑定视频：
                    <span className="mono" style={{ color: script.video_artifact_id ? '#34d399' : 'var(--text-muted)' }}>
                      {script.video_artifact_id ? `#${script.video_artifact_id.slice(0, 8)}` : '未绑定'}
                    </span>
                  </span>
                  <span>
                    背景音轨：
                    <span className="mono" style={{ color: script.background_artifact_id ? '#38bdf8' : 'var(--text-muted)' }}>
                      {script.background_artifact_id ? `#${script.background_artifact_id.slice(0, 8)}` : '未绑定'}
                    </span>
                  </span>
                </div>

                {(videoInfo || script.background_artifact_id) && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    {videoInfo?.dialogue_artifact_id && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() => void player.togglePlayArtifact(videoInfo.dialogue_artifact_id)}
                      >
                        {player.playingId === videoInfo.dialogue_artifact_id ? <Square size={11} /> : <Play size={11} />}
                        试听对白轨
                      </button>
                    )}
                    {(videoInfo?.background_artifact_id || script.background_artifact_id) && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() =>
                          void player.togglePlayArtifact(
                            (videoInfo?.background_artifact_id || script.background_artifact_id) as string,
                          )
                        }
                      >
                        {player.playingId === (videoInfo?.background_artifact_id || script.background_artifact_id) ? (
                          <Square size={11} />
                        ) : (
                          <Play size={11} />
                        )}
                        试听背景音轨
                      </button>
                    )}
                  </div>
                )}

                {videoInfo?.dialogue_artifact_id && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 4, borderTop: '1px solid var(--border-subtle)' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                      预计说话人数
                      <input
                        type="number"
                        className="field-input"
                        style={{ width: 64 }}
                        min={1}
                        max={8}
                        value={transcribeSpeakers}
                        onChange={(e) => setTranscribeSpeakers(Math.max(1, Number(e.target.value) || 2))}
                      />
                    </label>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ height: 28, fontSize: 12 }}
                      disabled={busyAction !== null}
                      onClick={() => void handleTranscribeDialogue()}
                    >
                      <Sparkles size={12} /> 转写对白轨生成台本
                    </button>
                  </div>
                )}
              </div>

              {transcribePreviewLines && (
                <div
                  className="studio-well"
                  style={{ padding: 10, borderColor: 'rgba(56,189,248,0.45)', display: 'flex', flexDirection: 'column', gap: 8 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                    <strong>对白转写预览（{transcribePreviewLines.length} 句）</strong>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() => void handleApplyLines(transcribePreviewLines, 'replace')}
                      >
                        替换当前台本
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() => setTranscribePreviewLines(null)}
                      >
                        放弃
                      </button>
                    </div>
                  </div>
                  <div style={{ maxHeight: 110, overflowY: 'auto', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    {transcribePreviewLines.slice(0, 6).map((l) => (
                      <div key={l.id}>
                        [{l.speaker}] {l.text}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Script/SRT Import & Translate/Polish */}
            <div className="studio-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 14 }}>
                  <FileText size={15} color="var(--accent-amber)" /> 台本 / SRT 导入与翻译润色
                </div>
                <label className="btn" style={{ height: 28, fontSize: 11.5, cursor: 'pointer' }}>
                  <Upload size={12} /> 读取 .srt / .txt
                  <input
                    type="file"
                    accept=".srt,.txt,text/plain"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      void f.text().then((t) => setImportText(t));
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
              </div>

              <textarea
                className="field-input"
                style={{ minHeight: 74, height: 'auto', padding: '8px 10px', whiteSpace: 'pre-wrap', resize: 'vertical', fontSize: 12 }}
                placeholder={'支持 SRT 字幕或台本格式，例如：\nA: 欢迎来到声音研究中心。\nB: 今天我们来测试多角色配音。'}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
              />

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  disabled={busyAction !== null || !importText.trim()}
                  onClick={() => void handleParseImport()}
                >
                  <FileText size={13} /> 解析导入预览
                </button>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <select
                    className="field-select"
                    style={{ width: 108 }}
                    value={targetLanguage}
                    onChange={(e) => setTargetLanguage(e.target.value as 'en' | 'zh')}
                  >
                    <option value="en">翻译为英文</option>
                    <option value="zh">翻译为中文</option>
                  </select>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                    <input type="checkbox" checked={polishText} onChange={(e) => setPolishText(e.target.checked)} />
                    口语润色
                  </label>
                  <button
                    type="button"
                    className="btn btn-accent"
                    disabled={busyAction !== null || script.lines.length === 0}
                    onClick={() => void handleTranslate()}
                  >
                    <Languages size={13} /> 翻译预览
                  </button>
                </div>
              </div>

              {importPreviewLines && (
                <div
                  className="studio-well"
                  style={{ padding: 10, borderColor: 'rgba(245,166,35,0.5)', display: 'flex', flexDirection: 'column', gap: 8 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, flexWrap: 'wrap', gap: 6 }}>
                    <strong>导入预览（共 {importPreviewLines.length} 句）</strong>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() => void handleApplyLines(importPreviewLines, 'replace')}
                      >
                        替换台本
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() => void handleApplyLines(importPreviewLines, 'append')}
                      >
                        追加到末尾
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() => setImportPreviewLines(null)}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                  <div style={{ maxHeight: 96, overflowY: 'auto', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    {importPreviewLines.slice(0, 6).map((l) => (
                      <div key={l.id}>
                        [{l.speaker}] {l.text}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {translatePreviewLines && (
                <div
                  className="studio-well"
                  style={{ padding: 10, borderColor: 'rgba(52,211,153,0.5)', display: 'flex', flexDirection: 'column', gap: 8 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                    <strong>翻译/润色预览（{translatePreviewLines.length} 句）</strong>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() => void handleApplyTranslation()}
                      >
                        确认应用译文
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ height: 26, fontSize: 11.5 }}
                        onClick={() => setTranslatePreviewLines(null)}
                      >
                        放弃
                      </button>
                    </div>
                  </div>
                  <div style={{ maxHeight: 110, overflowY: 'auto', fontSize: 11.5, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {translatePreviewLines.slice(0, 6).map((l) => (
                      <div key={l.id}>
                        <span style={{ color: 'var(--text-muted)' }}>{l.text}</span>
                        {' → '}
                        <span style={{ color: '#6ee7b7' }}>{l.translation || '(空)'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Roles Editor */}
          <RoleEditorSection
            projectId={proj.selectedProjectId}
            roles={script.roles}
            eligibleProjectArtifacts={eligibleProjectArtifacts}
            ineligibleProjectCount={ineligibleProjectCount}
            vaultRefs={vaultRefs}
            copyingVaultRoleIndex={copyingVaultRoleIndex}
            playingId={player.playingId}
            disabled={busyAction !== null}
            onChangeRoles={(roles) => {
              setScript((prev) => ({ ...prev, roles }));
              setDirty(true);
            }}
            onUploadRoleReference={(idx, file) => void handleUploadRoleReference(idx, file)}
            onCopyVaultReferenceToRole={(idx, item) => void handleCopyVaultReferenceToRole(idx, item)}
            onTogglePlay={(artId) => void player.togglePlayArtifact(artId)}
          />

          {/* Script Lines Editor */}
          <ScriptLinesTable
            lines={script.lines}
            roles={script.roles}
            overrunByLineId={overrunByLineId}
            synthesizingLineId={synthesizingLineId}
            playingId={player.playingId}
            disabled={busyAction !== null}
            onChangeLines={(lines) => {
              setScript((prev) => ({ ...prev, lines }));
              setDirty(true);
            }}
            onSynthesizeLine={(lineId) => void handleSynthesizeLine(lineId)}
            onSelectLineVersion={handleSelectLineVersion}
            onTogglePlay={(artId) => void player.togglePlayArtifact(artId)}
          />

          {/* Final Render & Download Panel */}
          <div className="studio-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>成片合成、时长对齐与背景混音</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                  将逐句选定版本按时间轴拼合，自动微调时长对齐并混合原视频背景音轨，导出最终音频、视频与 SRT 字幕。
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busyAction !== null || script.lines.length === 0}
                onClick={() => void handleRenderFinal()}
              >
                <Sparkles size={14} /> 渲染成片
              </button>
            </div>

            <div
              className="studio-well"
              style={{
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: 20,
                flexWrap: 'wrap',
              }}
            >
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={alignDuration}
                  onChange={(e) => setAlignDuration(e.target.checked)}
                />
                智能时长对齐
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, cursor: script.video_artifact_id ? 'pointer' : 'not-allowed' }}>
                <input
                  type="checkbox"
                  checked={includeVideo && Boolean(script.video_artifact_id)}
                  disabled={!script.video_artifact_id}
                  onChange={(e) => setIncludeVideo(e.target.checked)}
                />
                输出合成视频
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontSize: 12, flex: 1, minWidth: 220, maxWidth: 360 }}>
                <span style={{ whiteSpace: 'nowrap' }}>背景音轨增益</span>
                <input
                  type="range"
                  min={-24}
                  max={6}
                  step={1}
                  value={backgroundGainDb}
                  style={{ flex: 1 }}
                  onChange={(e) => setBackgroundGainDb(Number(e.target.value))}
                />
                <span className="mono" style={{ width: 44, textAlign: 'right' }}>{backgroundGainDb} dB</span>
              </label>
            </div>

            {renderResult && (
              <div
                className="studio-well"
                style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12, borderColor: 'rgba(52,211,153,0.45)' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <div style={{ fontWeight: 600, color: '#6ee7b7', fontSize: 13 }}>成片已就绪</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-accent"
                      onClick={() => void player.togglePlayArtifact(renderResult.audio_artifact_id)}
                    >
                      {player.playingId === renderResult.audio_artifact_id ? <Square size={12} /> : <Play size={12} />}
                      {player.playingId === renderResult.audio_artifact_id ? '停止试听' : '试听成品音频'}
                    </button>
                    <a
                      className="btn btn-ghost"
                      href={studioApi.artifactDownloadUrl(renderResult.audio_artifact_id)}
                      download
                    >
                      <Download size={13} /> 下载成品音频
                    </a>
                    {renderResult.video_artifact_id && (
                      <a
                        className="btn btn-ghost"
                        href={studioApi.artifactDownloadUrl(renderResult.video_artifact_id)}
                        download
                      >
                        <Download size={13} /> 下载翻译视频
                      </a>
                    )}
                    {renderResult.subtitle_artifact_id && (
                      <a
                        className="btn btn-ghost"
                        href={studioApi.artifactDownloadUrl(renderResult.subtitle_artifact_id)}
                        download
                      >
                        <Download size={13} /> 下载 SRT 字幕
                      </a>
                    )}
                  </div>
                </div>

                {renderResult.overruns && renderResult.overruns.length > 0 && (
                  <div style={{ fontSize: 12, color: '#fcd34d', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <AlertTriangle size={14} />
                    存在 {renderResult.overruns.length} 句超时：
                    {renderResult.overruns.map((o) => `${o.line_id} (+${Math.round(o.overrun_ms)}ms)`).join('，')}
                  </div>
                )}

                {renderResult.video_artifact_id && (
                  <video
                    controls
                    src={studioApi.artifactDownloadUrl(renderResult.video_artifact_id)}
                    style={{ width: '100%', maxHeight: 340, borderRadius: 8, background: '#000' }}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const VideoDubbingPage: React.FC = () => {
  const { projectId } = useParams<{ projectId?: string }>();

  if (!projectId) {
    return (
      <StudioProjectListView
        title="台本配音与视频翻译"
        subtitle="点选工程进入多角色配音、视频翻译与成片导出"
        basePath="/video"
        defaultCreateMode="text_dubbing"
        createPlaceholder="视频配音工程"
        createButtonLabel="新建配音工程"
        emptyTitle="还没有台本与视频配音工程"
        emptyDescription="新建工程即可上传 MP4/MKV 分离对白与背景轨，导入 SRT 或台本，分配多角色音色并合成翻译视频。"
        preferredModes={['text_dubbing']}
      />
    );
  }

  return <VideoDubbingWorkspace key={projectId} projectId={projectId} />;
};
