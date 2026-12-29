import { useCallback, useEffect, useRef, useState } from 'react';
import { PollingAbortedError, useJobPoller } from '@/hooks/useJobPoller';
import { useReferenceVault } from '@/hooks/useReferenceVault';
import type { Artifact, ReferenceVaultItem, TtsCapabilities } from '@/types/api';
import { dubbingApi } from '../api';
import { QUICK_INSTRUCTIONS } from '../constants';
import type { ReferenceCropState, TtsMode, TtsTakeItem } from '../types';

export function useDubbing() {
  const { items: vaultRefs } = useReferenceVault({ maxDurationMs: 30000 });
  const { activeJobId, pollJob, cancelActiveJob } = useJobPoller();

  const [caps, setCaps] = useState<TtsCapabilities | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [promptArtifact, setPromptArtifact] = useState<Artifact | null>(null);
  const [mode, setMode] = useState<TtsMode>('cross_lingual');
  const [text, setText] = useState('欢迎来到声音研究中心，这是一个本地运行的 CosyVoice3 语音合成测试。');
  const [promptText, setPromptText] = useState('');
  const [instruction, setInstruction] = useState(QUICK_INSTRUCTIONS[0][1]);
  const [speed, setSpeed] = useState(1.0);
  const [seed, setSeed] = useState('');
  const [fp16, setFp16] = useState(true);
  const [textFrontend, setTextFrontend] = useState(false);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState('24.0 kHz · 单声道 WAV');
  const [errorMsg, setErrorMsg] = useState('');
  const [takes, setTakes] = useState<TtsTakeItem[]>([]);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [cropState, setCropState] = useState<ReferenceCropState | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let active = true;
    void dubbingApi
      .getCapabilities()
      .then((res) => {
        if (active) setCaps(res);
      })
      .catch(() => {
        if (active) setCaps(null);
      });
    return () => {
      active = false;
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, []);

  const ensureProject = useCallback(async (): Promise<string> => {
    if (projectId) return projectId;
    const proj = await dubbingApi.createProject(`文本配音 · ${text.trim().slice(0, 14) || '语音合成'}`);
    setProjectId(proj.id);
    return proj.id;
  }, [projectId, text]);

  const handleUploadReference = useCallback(
    async (file?: File) => {
      if (!file) return;
      setErrorMsg('');
      try {
        const ctx = new AudioContext();
        const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
        await ctx.close();
        if (decoded.duration > 30) {
          setCropState({
            buffer: decoded,
            filename: file.name,
            startSec: 0,
            endSec: Math.min(15, decoded.duration),
          });
          return;
        }
        const pid = await ensureProject();
        const art = await dubbingApi.uploadReference(pid, file);
        setPromptArtifact(art);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '参考音频上传失败');
      }
    },
    [ensureProject],
  );

  const handleReuseVault = useCallback(
    async (item: ReferenceVaultItem) => {
      setErrorMsg('');
      try {
        const res = await fetch(item.download_url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const file = new File([blob], item.filename, { type: blob.type || 'audio/wav' });
        await handleUploadReference(file);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '复用参考音频失败');
      }
    },
    [handleUploadReference],
  );

  const togglePlayTake = useCallback(
    (take: TtsTakeItem) => {
      if (playingId === take.id) {
        audioRef.current?.pause();
        setPlayingId(null);
        return;
      }
      if (!audioRef.current) {
        audioRef.current = new Audio();
        audioRef.current.onended = () => setPlayingId(null);
      }
      audioRef.current.src = take.downloadUrl;
      void audioRef.current
        .play()
        .then(() => setPlayingId(take.id))
        .catch(() => setPlayingId(null));
    },
    [playingId],
  );

  const handleSynthesize = useCallback(async () => {
    if (!promptArtifact) {
      setErrorMsg('请在右侧上传或选择一段 ≤ 30 秒的参考干声');
      return;
    }
    if (!text.trim()) {
      setErrorMsg('请输入需要合成的台词文本');
      return;
    }
    if (mode === 'zero_shot' && !promptText.trim()) {
      setErrorMsg('零样本克隆模式需要填写参考音频里说的原文');
      return;
    }
    if (mode === 'instruct' && !instruction.trim()) {
      setErrorMsg('指令控制模式需要填写语气指令');
      return;
    }

    setErrorMsg('');
    setBusy(true);
    setProgress(10);
    setStatusMsg('正在提交 CosyVoice3 合成任务…');

    try {
      const pid = await ensureProject();
      const job = await dubbingApi.startTts(pid, {
        model_id: caps?.model_id ?? 'cosyvoice3-fun-0.5b',
        text: text.trim(),
        mode,
        prompt_artifact_id: promptArtifact.id,
        prompt_text: mode === 'zero_shot' ? promptText.trim() : undefined,
        instruction: mode === 'instruct' ? instruction.trim() : undefined,
        speed,
        seed: seed.trim() !== '' ? Number(seed) : undefined,
        fp16,
        text_frontend: textFrontend,
      });

      const finished = await pollJob(job.id, {
        intervalMs: 700,
        label: '语音合成',
        resolveOnCancel: true,
        onUpdate: (j) => {
          setProgress(j.progress);
          setStatusMsg(j.message || '正在合成语音…');
        },
      });

      if (finished.status === 'cancelled') return;

      const artId = String(finished.metrics?.tts_artifact_id ?? '');
      if (!artId) throw new Error('后端未返回 tts_artifact_id');

      const take: TtsTakeItem = {
        id: artId,
        filename: `cosyvoice_${artId.slice(0, 8)}.wav`,
        mode,
        text: text.trim(),
        speed,
        downloadUrl: dubbingApi.artifactDownloadUrl(artId),
        createdAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      };
      setTakes((prev) => [take, ...prev]);
      setProgress(100);
      setStatusMsg('24.0 kHz · 单声道 WAV · 合成完成');
      togglePlayTake(take);
    } catch (err) {
      if (err instanceof PollingAbortedError) return;
      setErrorMsg(err instanceof Error ? err.message : '语音合成失败');
    } finally {
      setBusy(false);
    }
  }, [
    caps?.model_id,
    ensureProject,
    fp16,
    instruction,
    mode,
    pollJob,
    promptArtifact,
    promptText,
    seed,
    speed,
    text,
    textFrontend,
    togglePlayTake,
  ]);

  const handleCancelJob = useCallback(() => {
    void cancelActiveJob().catch((err) => {
      setErrorMsg(err instanceof Error ? err.message : '取消任务失败');
    });
  }, [cancelActiveJob]);

  return {
    caps,
    vaultRefs,
    promptArtifact,
    setPromptArtifact,
    mode,
    setMode,
    text,
    setText,
    promptText,
    setPromptText,
    instruction,
    setInstruction,
    speed,
    setSpeed,
    seed,
    setSeed,
    fp16,
    setFp16,
    textFrontend,
    setTextFrontend,
    busy,
    activeJobId,
    progress,
    statusMsg,
    errorMsg,
    takes,
    playingId,
    cropState,
    setCropState,
    handleUploadReference,
    handleReuseVault,
    togglePlayTake,
    handleSynthesize,
    handleCancelJob,
  };
}
