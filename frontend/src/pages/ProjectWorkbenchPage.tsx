import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Download,
  FolderOpen,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  SkipBack,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { studioApi } from '@/api/client';
import type {
  Artifact,
  MixPresetItem,
  ModelItem,
  Project,
  ReferenceVaultItem,
} from '@/types/api';
import { RotaryKnob } from '@/components/RotaryKnob';
import { VuMeter } from '@/components/VuMeter';
import { ModelImportModal } from '@/components/ModelImportModal';
import { useSettingsStore } from '@/stores/settingsStore';
import { openFolderDesktop } from '@/utils/desktopBridge';

type TrackKey = 'source' | 'vocals' | 'inst' | 'converted' | 'mix';
type StepId = 1 | 2 | 3 | 4 | 5;

const STATUS_CN: Record<string, string> = {
  draft: '草稿',
  separated: '已分离',
  converted: '已变声',
  mixed: '已混音',
  completed: '已完成',
};

const DEFAULT_MIX_PRESETS: MixPresetItem[] = [
  {
    id: 'standard',
    name: '标准',
    description: '只按人声和音乐音量混合',
    defaults: { auto_balance: false, music_ducking: false, ducking_db: 0, clarity: 0, naturalness: 0 },
  },
  {
    id: 'natural',
    name: '自然融合',
    description: '自动平衡音量，让音乐在人声出现时稍微退后',
    defaults: { auto_balance: true, music_ducking: true, ducking_db: 4.0, clarity: 0.35, naturalness: 0.25 },
  },
  {
    id: 'clear',
    name: '人声清楚',
    description: '让人声更容易听清',
    defaults: { auto_balance: true, music_ducking: true, ducking_db: 5.0, clarity: 0.65, naturalness: 0.15 },
  },
  {
    id: 'soft',
    name: '柔和',
    description: '让人声更柔和，保留更多音乐氛围',
    defaults: { auto_balance: true, music_ducking: true, ducking_db: 3.0, clarity: 0.25, naturalness: 0.45 },
  },
];

function fmtTime(sec: number, tenth = false): string {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60).toString().padStart(2, '0');
  const r = Math.floor(s % 60).toString().padStart(2, '0');
  return tenth ? `${m}:${r}.${Math.floor((s % 1) * 10)}` : `${m}:${r}`;
}

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

async function decodePeaks(ctx: AudioContext, ab: ArrayBuffer, peakCount = 240): Promise<{ buffer: AudioBuffer; peaks: number[] }> {
  const buffer = await ctx.decodeAudioData(ab.slice(0));
  const ch = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / peakCount));
  const peaks: number[] = [];
  let max = 0.005;
  for (let i = 0; i < peakCount; i++) {
    let p = 0;
    const base = i * step;
    const stride = Math.max(1, Math.floor(step / 10));
    for (let j = 0; j < step; j += stride) {
      const v = Math.abs(ch[base + j] || 0);
      if (v > p) p = v;
    }
    peaks.push(p);
    if (p > max) max = p;
  }
  return { buffer, peaks: peaks.map((v) => Math.max(0.04, v / max)) };
}

interface TrackLaneCanvasProps {
  peaks: number[] | null;
  color: string;
  progress: number;
  snippetBand?: { startRatio: number; endRatio: number; ready: boolean } | null;
  onScrub: (ratio: number) => void;
}

const TrackLaneCanvas: React.FC<TrackLaneCanvasProps> = ({ peaks, color, progress, snippetBand, onScrub }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 680;
    const h = cv.clientHeight || 48;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const mid = h / 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(w, mid);
    ctx.stroke();

    if (peaks && peaks.length > 0) {
      const step = w / peaks.length;
      const barW = Math.max(1.2, step * 0.56);
      for (let i = 0; i < peaks.length; i++) {
        const played = i / peaks.length <= progress;
        const bh = Math.max(2, peaks[i] * (h - 8));
        ctx.fillStyle = played ? color : `${color}45`;
        ctx.fillRect(i * step, mid - bh / 2, barW, bh);
      }
    } else {
      ctx.fillStyle = 'rgba(146,146,158,0.45)';
      ctx.font = '11px sans-serif';
      ctx.fillText('正在解码音频波形…', 12, mid + 4);
    }

    if (snippetBand) {
      const x1 = Math.max(0, Math.min(w, snippetBand.startRatio * w));
      const x2 = Math.max(x1 + 6, Math.min(w, snippetBand.endRatio * w));
      ctx.fillStyle = snippetBand.ready ? 'rgba(217,155,67,0.16)' : 'rgba(97,174,214,0.14)';
      ctx.fillRect(x1, 0, x2 - x1, h);
      ctx.fillStyle = snippetBand.ready ? '#d99b43' : '#61aed6';
      ctx.fillRect(x1, 0, 2, h);
      ctx.fillRect(x2 - 2, 0, 2, h);
    }

    const px = Math.round(progress * w) + 0.5;
    ctx.strokeStyle = '#ededf0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }, [peaks, color, progress, snippetBand]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: '100%', height: 48, display: 'block', cursor: 'crosshair' }}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const r = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        onScrub(r);
      }}
    />
  );
};

export const ProjectWorkbenchPage: React.FC = () => {
  const { projectId: routeProjectId } = useParams<{ projectId?: string }>();
  const navigate = useNavigate();
  const { storagePaths, runtime } = useSettingsStore();

  const [project, setProject] = useState<Project | null>(null);
  const [projectName, setProjectName] = useState('未命名歌曲项目');
  const [step, setStep] = useState<StepId>(1);
  const [completedMax, setCompletedMax] = useState(0);

  const [artifacts, setArtifacts] = useState<Partial<Record<Artifact['kind'], Artifact>>>({});
  const [peaksMap, setPeaksMap] = useState<Partial<Record<TrackKey, number[]>>>({});
  const [durationSec, setDurationSec] = useState(0);

  const [models, setModels] = useState<ModelItem[]>([]);
  const [vaultRefs, setVaultRefs] = useState<ReferenceVaultItem[]>([]);
  const [mixPresets, setMixPresets] = useState<MixPresetItem[]>(DEFAULT_MIX_PRESETS);

  // Step 02 Sep params
  const [sepModel, setSepModel] = useState('bs-roformer');
  const [sepPreset, setSepPreset] = useState<'vocal_quality' | 'fast_preview' | 'karaoke_clean'>('vocal_quality');
  const [sepDereverb, setSepDereverb] = useState(false);
  const [sepDenoise, setSepDenoise] = useState(false);

  // Step 03 Seed-VC / RVC params
  const [conversionEngine, setConversionEngine] = useState<'seedvc' | 'rvc'>('seedvc');
  const [seedModel, setSeedModel] = useState('seedvc-base-f0');
  const [rvcModel, setRvcModel] = useState('');
  const [rvcUseIndex, setRvcUseIndex] = useState(true);
  const [rvcF0Method, setRvcF0Method] = useState<'rmvpe' | 'crepe' | 'harvest' | 'pm'>('rmvpe');
  const [rvcIndexRate, setRvcIndexRate] = useState(0.75);
  const [rvcProtect, setRvcProtect] = useState(0.33);
  const [catalogModels, setCatalogModels] = useState<ModelItem[]>([]);
  const [showRvcImport, setShowRvcImport] = useState(false);
  const [stepsCount, setStepsCount] = useState(30);
  const [pitchShift, setPitchShift] = useState(0);
  const [lengthAdjust, setLengthAdjust] = useState(1.0);
  const [cfgRate, setCfgRate] = useState(0.7);
  const [autoF0, setAutoF0] = useState(false);
  const [snipStartSec, setSnipStartSec] = useState(0);
  const [snipLenSec, setSnipLenSec] = useState<5 | 10 | 15>(15);
  const [snipPlaying, setSnipPlaying] = useState(false);

  // Step 04 A/B
  const [abMode, setAbMode] = useState<'source' | 'original' | 'converted' | 'mix_preview'>('converted');

  // Step 05 Mix & real-time Web Audio DSP
  const [mixPresetId, setMixPresetId] = useState<'standard' | 'natural' | 'clear' | 'soft'>('natural');
  const [liveOptimize, setLiveOptimize] = useState(true);
  const [vocalDb, setVocalDb] = useState(0);
  const [instDb, setInstDb] = useState(0);
  const [autoBalance, setAutoBalance] = useState(true);
  const [musicDucking, setMusicDucking] = useState(true);
  const [duckingDb, setDuckingDb] = useState(4.0);
  const [clarity, setClarity] = useState(0.35);
  const [naturalness, setNaturalness] = useState(0.25);
  const [fadeInMs, setFadeInMs] = useState(0);
  const [fadeOutMs, setFadeOutMs] = useState(0);
  const [autoLoudness, setAutoLoudness] = useState(true);
  const [outFormat, setOutFormat] = useState<'wav' | 'mp3'>('wav');
  const [outSampleRate, setOutSampleRate] = useState<22050 | 44100 | 48000>(44100);

  // Track Solo/Mute + Transport
  const [tracks, setTracks] = useState<Record<TrackKey, { solo: boolean; mute: boolean }>>({
    source: { solo: false, mute: false },
    vocals: { solo: false, mute: false },
    inst: { solo: false, mute: false },
    converted: { solo: false, mute: false },
    mix: { solo: false, mute: false },
  });
  const [playing, setPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);
  const [masterVol, setMasterVol] = useState(1.0);
  const [vu, setVu] = useState<[number, number]>([0.04, 0.04]);

  // Busy & status
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [jobProgress, setJobProgress] = useState(0);
  const [jobMsg, setJobMsg] = useState('等待导入原唱音频');
  const [errorMsg, setErrorMsg] = useState('');

  // Audio refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const buffersRef = useRef<Partial<Record<TrackKey | 'preview', AudioBuffer>>>({});
  const activeNodesRef = useRef<Array<{ key: TrackKey; src: AudioBufferSourceNode; gain: GainNode }>>([]);
  const dspNodesRef = useRef<{ clarityGains: GainNode[]; room1Gains: GainNode[]; room2Gains: GainNode[] }>({
    clarityGains: [],
    room1Gains: [],
    room2Gains: [],
  });
  const masterGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const playTimerRef = useRef<number | null>(null);
  const playStartCtxRef = useRef(0);
  const playStartOffsetRef = useRef(0);
  const snipAudioRef = useRef<HTMLAudioElement | null>(null);
  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);

  const ensureAudioCtx = () => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioContext();
    }
    return audioCtxRef.current;
  };

  const stopPlayback = useCallback(() => {
    for (const n of activeNodesRef.current) {
      try {
        n.src.stop();
      } catch {}
    }
    activeNodesRef.current = [];
    dspNodesRef.current = { clarityGains: [], room1Gains: [], room2Gains: [] };
    if (playTimerRef.current != null) {
      window.clearInterval(playTimerRef.current);
      playTimerRef.current = null;
    }
    setPlaying(false);
    setVu([0.04, 0.04]);
  }, []);

  const stopSnip = useCallback(() => {
    snipAudioRef.current?.pause();
    setSnipPlaying(false);
  }, []);

  // Load models, mix presets, vault refs once
  useEffect(() => {
    void studioApi.listModelCatalog().then((cat) => {
      if (cat) setCatalogModels(cat);
    });
    void studioApi.listModels().then((m) => {
      if (!m) return;
      setModels(m);
      const uvr = m.filter((x) => x.engine === 'uvr5');
      if (uvr.length) setSepModel(uvr[0].id);
      const sv = m.filter((x) => x.engine === 'seedvc' && x.id !== 'seedvc-realtime');
      if (sv.length) setSeedModel(sv.some((x) => x.id === 'seedvc-base-f0') ? 'seedvc-base-f0' : sv[0].id);
      const rv = m.filter((x) => x.engine === 'rvc' && x.id !== 'rvc-base-assets');
      if (rv.length) setRvcModel(rv[0].id);
    });
    void studioApi.getMixPresets().then((res) => {
      if (res.items?.length) setMixPresets(res.items);
    }).catch(() => {});
    void studioApi.listReferenceVault(25).then(setVaultRefs).catch(() => {});
    return () => {
      stopPlayback();
      stopSnip();
    };
  }, [stopPlayback, stopSnip]);

  const decodeArtifactToTrack = useCallback(async (artifactId: string, key: TrackKey | 'preview') => {
    try {
      const res = await fetch(studioApi.artifactDownloadUrl(artifactId));
      if (!res.ok) return;
      const ctx = ensureAudioCtx();
      const { buffer, peaks } = await decodePeaks(ctx, await res.arrayBuffer());
      buffersRef.current[key] = buffer;
      if (key !== 'preview') {
        setPeaksMap((prev) => ({ ...prev, [key]: peaks }));
      }
      if (key === 'source' && buffer.duration > 0) {
        setDurationSec((cur) => (cur > 0 ? cur : buffer.duration));
      }
    } catch {
      // ignore decode failure
    }
  }, []);

  // Load opened project if routeProjectId exists
  useEffect(() => {
    stopPlayback();
    stopSnip();
    buffersRef.current = {};
    setPeaksMap({});
    setErrorMsg('');

    if (!routeProjectId) {
      setProject(null);
      setProjectName('未命名歌曲项目');
      setArtifacts({});
      setDurationSec(0);
      setStep(1);
      setCompletedMax(0);
      setPlayProgress(0);
      setJobMsg('等待导入原唱音频');
      return;
    }

    let cancelled = false;
    (async () => {
      setJobMsg('正在恢复项目音轨…');
      try {
        const listRes = await studioApi.listProjects(1, 50);
        const found = listRes.items.find((p) => p.id === routeProjectId) ?? null;
        if (cancelled) return;
        if (found) {
          setProject(found);
          setProjectName(found.name);
        }
        const arts = await studioApi.listArtifacts(routeProjectId);
        if (cancelled) return;
        const latest: Partial<Record<Artifact['kind'], Artifact>> = {};
        for (const a of arts) latest[a.kind] = a;
        setArtifacts(latest);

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
          setTracks({
            source: { solo: false, mute: false },
            vocals: { solo: false, mute: false },
            inst: { solo: false, mute: false },
            converted: { solo: false, mute: false },
            mix: { solo: false, mute: false },
          });
        }

        const jobs: Array<Promise<void>> = [];
        if (latest.source) jobs.push(decodeArtifactToTrack(latest.source.id, 'source'));
        if (latest.vocals) jobs.push(decodeArtifactToTrack(latest.vocals.id, 'vocals'));
        if (latest.instrumental) jobs.push(decodeArtifactToTrack(latest.instrumental.id, 'inst'));
        if (latest.converted_vocal) jobs.push(decodeArtifactToTrack(latest.converted_vocal.id, 'converted'));
        if (latest.mix) jobs.push(decodeArtifactToTrack(latest.mix.id, 'mix'));
        await Promise.allSettled(jobs);
        if (!cancelled) setJobMsg(`已恢复项目（${arts.length} 个音频产物）`);
      } catch (err) {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : '加载项目失败');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [routeProjectId, decodeArtifactToTrack, stopPlayback, stopSnip]);

  const activeLanes = useMemo(() => {
    const list: Array<{ key: TrackKey; title: string; meta: string; color: string }> = [];
    if (artifacts.source) {
      list.push({ key: 'source', title: '原唱母带', meta: artifacts.source.filename, color: '#d4d4dc' });
    }
    if (artifacts.vocals) {
      list.push({ key: 'vocals', title: '人声干声', meta: `${sepModel}`, color: '#61aed6' });
    }
    if (artifacts.instrumental) {
      list.push({ key: 'inst', title: '纯净伴奏', meta: `${sepModel}`, color: '#9589c4' });
    }
    if (artifacts.converted_vocal) {
      list.push({ key: 'converted', title: '变声人声', meta: conversionEngine === 'rvc' ? 'RVC' : 'Seed-VC', color: '#d99b43' });
    }
    if (artifacts.mix) {
      list.push({ key: 'mix', title: '混音成品', meta: artifacts.mix.filename, color: '#4ade80' });
    }
    return list;
  }, [artifacts, conversionEngine, sepModel]);

  const effectiveGainForKey = useCallback(
    (key: TrackKey) => {
      const anySolo = activeLanes.some((l) => tracks[l.key]?.solo);
      const tr = tracks[key];
      if (anySolo ? !tr.solo : tr.mute) return 0;
      if (key === 'vocals' || key === 'converted') return dbToLinear(vocalDb);
      if (key === 'inst') {
        const duckFactor = step === 5 && liveOptimize && musicDucking ? dbToLinear(-duckingDb * 0.45) : 1;
        return dbToLinear(instDb) * duckFactor;
      }
      return 1;
    },
    [activeLanes, tracks, vocalDb, instDb, step, liveOptimize, musicDucking, duckingDb],
  );

  // Live gain & DSP updates while playing
  useEffect(() => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const node of activeNodesRef.current) {
      try {
        node.gain.gain.setTargetAtTime(effectiveGainForKey(node.key), now, 0.02);
      } catch {}
    }
    const activeDsp = step === 5 && liveOptimize;
    for (const g of dspNodesRef.current.clarityGains) {
      try { g.gain.setTargetAtTime(activeDsp ? 0.35 * clarity : 0, now, 0.02); } catch {}
    }
    for (const g of dspNodesRef.current.room1Gains) {
      try { g.gain.setTargetAtTime(activeDsp ? 0.045 * naturalness : 0, now, 0.02); } catch {}
    }
    for (const g of dspNodesRef.current.room2Gains) {
      try { g.gain.setTargetAtTime(activeDsp ? 0.025 * naturalness : 0, now, 0.02); } catch {}
    }
  }, [effectiveGainForKey, step, liveOptimize, clarity, naturalness]);

  useEffect(() => {
    if (masterGainRef.current && audioCtxRef.current) {
      masterGainRef.current.gain.setTargetAtTime(masterVol, audioCtxRef.current.currentTime, 0.02);
    }
  }, [masterVol]);

  const startPlaybackAt = useCallback(
    (ratio: number) => {
      stopPlayback();
      stopSnip();
      const dur = durationSec || buffersRef.current.source?.duration || 0;
      if (dur <= 0) return;

      const ctx = ensureAudioCtx();
      if (ctx.state === 'suspended') void ctx.resume();

      const masterGain = ctx.createGain();
      masterGain.gain.value = masterVol;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      masterGain.connect(analyser);
      analyser.connect(ctx.destination);
      masterGainRef.current = masterGain;
      analyserRef.current = analyser;

      const offsetSec = Math.max(0, Math.min(dur - 0.05, ratio * dur));
      playStartOffsetRef.current = offsetSec;
      playStartCtxRef.current = ctx.currentTime;

      const nextNodes: Array<{ key: TrackKey; src: AudioBufferSourceNode; gain: GainNode }> = [];
      const cGains: GainNode[] = [];
      const r1Gains: GainNode[] = [];
      const r2Gains: GainNode[] = [];

      for (const key of ['source', 'vocals', 'inst', 'converted', 'mix'] as TrackKey[]) {
        const buf = buffersRef.current[key];
        if (!buf || offsetSec >= buf.duration) continue;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const gain = ctx.createGain();
        gain.gain.value = effectiveGainForKey(key);
        src.connect(gain);
        gain.connect(masterGain);

        if (key === 'vocals' || key === 'converted') {
          const hp = ctx.createBiquadFilter();
          hp.type = 'highpass';
          hp.frequency.value = 1800;
          const cg = ctx.createGain();
          cg.gain.value = step === 5 && liveOptimize ? 0.35 * clarity : 0;
          gain.connect(hp);
          hp.connect(cg);
          cg.connect(masterGain);
          cGains.push(cg);

          const d1 = ctx.createDelay(0.1);
          d1.delayTime.value = 0.017;
          const rg1 = ctx.createGain();
          rg1.gain.value = step === 5 && liveOptimize ? 0.045 * naturalness : 0;
          gain.connect(d1);
          d1.connect(rg1);
          rg1.connect(masterGain);
          r1Gains.push(rg1);

          const d2 = ctx.createDelay(0.1);
          d2.delayTime.value = 0.031;
          const rg2 = ctx.createGain();
          rg2.gain.value = step === 5 && liveOptimize ? 0.025 * naturalness : 0;
          gain.connect(d2);
          d2.connect(rg2);
          rg2.connect(masterGain);
          r2Gains.push(rg2);
        }

        src.start(0, offsetSec);
        nextNodes.push({ key, src, gain });
      }

      if (nextNodes.length === 0) return;
      activeNodesRef.current = nextNodes;
      dspNodesRef.current = { clarityGains: cGains, room1Gains: r1Gains, room2Gains: r2Gains };
      setPlaying(true);

      const freqData = new Uint8Array(analyser.frequencyBinCount);
      playTimerRef.current = window.setInterval(() => {
        const curSec = playStartOffsetRef.current + (ctx.currentTime - playStartCtxRef.current);
        if (curSec >= dur) {
          if (loopEnabled) {
            startPlaybackAt(0);
          } else {
            setPlayProgress(0);
            stopPlayback();
          }
          return;
        }
        setPlayProgress(curSec / dur);
        analyser.getByteFrequencyData(freqData);
        let sum = 0;
        for (let i = 0; i < freqData.length; i++) sum += freqData[i];
        const lv = Math.min(0.96, (sum / (freqData.length * 255)) * 2.4 + 0.04);
        setVu([lv, Math.min(0.96, lv * (0.94 + Math.random() * 0.1))]);
      }, 45);
    },
    [
      durationSec,
      masterVol,
      effectiveGainForKey,
      step,
      liveOptimize,
      clarity,
      naturalness,
      loopEnabled,
      stopPlayback,
      stopSnip,
    ],
  );

  const togglePlayback = useCallback(() => {
    if (playing) stopPlayback();
    else startPlaybackAt(playProgress);
  }, [playing, playProgress, stopPlayback, startPlaybackAt]);

  // Scoped keyboard shortcuts (only active inside opened project detail!)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayback();
      } else if (e.key === 'l' || e.key === 'L') {
        setLoopEnabled((v) => !v);
      } else if (e.code === 'ArrowLeft' && durationSec > 0) {
        e.preventDefault();
        const nextR = Math.max(0, playProgress - 5 / durationSec);
        setPlayProgress(nextR);
        if (playing) startPlaybackAt(nextR);
      } else if (e.code === 'ArrowRight' && durationSec > 0) {
        e.preventDefault();
        const nextR = Math.min(0.99, playProgress + 5 / durationSec);
        setPlayProgress(nextR);
        if (playing) startPlaybackAt(nextR);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlayback, durationSec, playProgress, playing, startPlaybackAt]);

  const pollJobUntilDone = async (jobId: string, label: string) => {
    while (true) {
      const job = await studioApi.getJob(jobId);
      setJobProgress(job.progress ?? 0);
      setJobMsg(job.message || label);
      if (job.status === 'completed') return job;
      if (job.status === 'failed' || job.status === 'cancelled') {
        throw new Error(job.error_message || job.message || `${label}失败`);
      }
      await new Promise((r) => window.setTimeout(r, 850));
    }
  };

  const ensureProject = async (fallbackName?: string): Promise<string> => {
    if (project?.id) return project.id;
    const created = await studioApi.createProject((projectName || fallbackName || '未命名歌曲项目').trim(), 'song_conversion');
    setProject(created);
    setProjectName(created.name);
    navigate(`/projects/${created.id}`, { replace: true });
    return created.id;
  };

  const handleUploadSource = async (file?: File) => {
    if (!file) return;
    stopPlayback();
    setErrorMsg('');
    setBusyAction('upload_source');
    setJobProgress(20);
    setJobMsg(`正在上传原唱 ${file.name}…`);
    try {
      const baseName = file.name.replace(/\.[^.]+$/, '');
      if (!project && projectName === '未命名歌曲项目') setProjectName(baseName);
      const pid = await ensureProject(baseName);
      const art = await studioApi.uploadSource(pid, file);
      setArtifacts({ source: art });
      if (art.duration_ms) {
        const d = art.duration_ms / 1000;
        setDurationSec(d);
        setSnipStartSec(Math.min(Math.floor(d * 0.2), Math.max(0, Math.floor(d - 15))));
      }
      await decodeArtifactToTrack(art.id, 'source');
      setCompletedMax(1);
      setJobProgress(100);
      setJobMsg(`原唱已上传（${art.filename}）`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '原唱上传失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeparation = async () => {
    if (!project?.id || !artifacts.source) return;
    stopPlayback();
    setErrorMsg('');
    setBusyAction('separation');
    setJobProgress(5);
    setJobMsg('正在提交 UVR5 人声分离任务…');
    try {
      const job = await studioApi.startSeparation(project.id, {
        model_id: sepModel,
        preset: sepPreset,
        denoise: sepDenoise,
        dereverb: sepDereverb,
        skip_with_existing_inst: false,
      });
      await pollJobUntilDone(job.id, 'UVR5 人声分离');
      const arts = await studioApi.listArtifacts(project.id);
      const latest: Partial<Record<Artifact['kind'], Artifact>> = {};
      for (const a of arts) latest[a.kind] = a;
      setArtifacts(latest);
      await Promise.allSettled([
        latest.vocals ? decodeArtifactToTrack(latest.vocals.id, 'vocals') : Promise.resolve(),
        latest.instrumental ? decodeArtifactToTrack(latest.instrumental.id, 'inst') : Promise.resolve(),
      ]);
      setTracks((prev) => ({
        ...prev,
        source: { solo: false, mute: true },
        vocals: { solo: false, mute: false },
        inst: { solo: false, mute: false },
      }));
      setCompletedMax((m) => Math.max(m, 2));
      setStep(3);
      setJobProgress(100);
      setJobMsg('人声与伴奏分离完成');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '人声分离失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadRef = async (file?: File) => {
    if (!file) return;
    setErrorMsg('');
    setBusyAction('upload_ref');
    setJobMsg(`正在上传参考音频 ${file.name}…`);
    try {
      const pid = await ensureProject();
      const art = await studioApi.uploadReference(pid, file);
      setArtifacts((prev) => ({ ...prev, reference: art }));
      setJobMsg(`参考音频已上传（${art.filename}）`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '参考音频上传失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReuseVaultRef = async (item: ReferenceVaultItem) => {
    setErrorMsg('');
    setBusyAction('upload_ref');
    setJobMsg(`正在复用参考音色 ${item.filename}…`);
    try {
      const res = await fetch(item.download_url);
      if (!res.ok) throw new Error(`下载参考音色失败 (HTTP ${res.status})`);
      const blob = await res.blob();
      const file = new File([blob], item.filename, { type: blob.type || 'audio/wav' });
      await handleUploadRef(file);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '复用参考音色失败');
      setBusyAction(null);
    }
  };

  const handleSnippetPreview = async () => {
    const useRvc = conversionEngine === 'rvc';
    if (!project?.id || !artifacts.vocals || (!useRvc && !artifacts.reference) || (useRvc && !rvcModel)) return;
    stopPlayback();
    stopSnip();
    setErrorMsg('');
    setBusyAction('preview');
    setJobProgress(5);
    setJobMsg(`正在生成 ${snipLenSec} 秒试听片段…`);
    try {
      const maxMs = Math.round(artifacts.vocals.duration_ms || durationSec * 1000 || 15000);
      const startMs = Math.max(0, Math.round(snipStartSec * 1000));
      const endMs = Math.min(maxMs, startMs + snipLenSec * 1000);
      const job = await studioApi.startConversionPreview(project.id, useRvc
        ? {
            engine: 'rvc',
            vocal_artifact_id: artifacts.vocals.id,
            voice_model_id: rvcModel || null,
            index_model_id: rvcUseIndex ? (selectedRvcModel?.index_model_id ?? null) : null,
            f0_method: rvcF0Method,
            index_rate: rvcIndexRate,
            protect: rvcProtect,
            reference_artifact_id: null,
            pitch_shift: pitchShift,
            diffusion_steps: stepsCount,
            length_adjust: lengthAdjust,
            inference_cfg_rate: cfgRate,
            f0_condition: false,
            auto_f0_adjust: false,
            segment_start_ms: startMs,
            segment_end_ms: Math.max(startMs + 1000, endMs),
          }
        : {
            engine: 'seedvc',
            vocal_artifact_id: artifacts.vocals.id,
            voice_model_id: seedModel,
            reference_artifact_id: artifacts.reference!.id,
            pitch_shift: pitchShift,
            diffusion_steps: stepsCount,
            length_adjust: lengthAdjust,
            inference_cfg_rate: cfgRate,
            f0_condition: seedModel === 'seedvc-base-f0',
            auto_f0_adjust: autoF0,
            segment_start_ms: startMs,
            segment_end_ms: Math.max(startMs + 1000, endMs),
          });
      const done = await pollJobUntilDone(job.id, useRvc ? 'RVC 片段试听' : 'Seed-VC 片段试听');
      const prevId = String(done.metrics?.preview_artifact_id ?? '');
      if (prevId) {
        setArtifacts((prev) => ({
          ...prev,
          preview: {
            id: prevId,
            project_id: project.id,
            kind: 'preview',
            filename: 'preview.wav',
            media_type: 'audio/wav',
            storage_key: '',
            created_at: new Date().toISOString(),
          },
        }));
      }
      setJobProgress(100);
      setJobMsg('试听片段已生成');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '片段试听失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleFullConversion = async () => {
    const useRvc = conversionEngine === 'rvc';
    if (!project?.id || !artifacts.vocals || (!useRvc && !artifacts.reference) || (useRvc && !rvcModel)) return;
    stopPlayback();
    stopSnip();
    setErrorMsg('');
    setBusyAction('conversion');
    setJobProgress(5);
    setJobMsg(useRvc ? '正在执行 RVC 整首人声变换…' : '正在执行 Seed-VC 整首人声变换…');
    try {
      const job = await studioApi.startConversion(project.id, useRvc
        ? {
            engine: 'rvc',
            vocal_artifact_id: artifacts.vocals.id,
            voice_model_id: rvcModel || null,
            index_model_id: rvcUseIndex ? (selectedRvcModel?.index_model_id ?? null) : null,
            f0_method: rvcF0Method,
            index_rate: rvcIndexRate,
            protect: rvcProtect,
            reference_artifact_id: null,
            pitch_shift: pitchShift,
            diffusion_steps: stepsCount,
            length_adjust: lengthAdjust,
            inference_cfg_rate: cfgRate,
            f0_condition: false,
            auto_f0_adjust: false,
          }
        : {
            engine: 'seedvc',
            vocal_artifact_id: artifacts.vocals.id,
            voice_model_id: seedModel,
            reference_artifact_id: artifacts.reference!.id,
            pitch_shift: pitchShift,
            diffusion_steps: stepsCount,
            length_adjust: lengthAdjust,
            inference_cfg_rate: cfgRate,
            f0_condition: seedModel === 'seedvc-base-f0',
            auto_f0_adjust: autoF0,
          });
      await pollJobUntilDone(job.id, useRvc ? 'RVC 整首人声变换' : 'Seed-VC 整首人声变换');
      const arts = await studioApi.listArtifacts(project.id);
      const latest: Partial<Record<Artifact['kind'], Artifact>> = {};
      for (const a of arts) latest[a.kind] = a;
      setArtifacts(latest);
      if (latest.converted_vocal) await decodeArtifactToTrack(latest.converted_vocal.id, 'converted');
      setCompletedMax((m) => Math.max(m, 4));
      applyAbPreset('converted');
      setStep(4);
      setJobProgress(100);
      setJobMsg('整首变声人声已生成');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '整首变声失败');
    } finally {
      setBusyAction(null);
    }
  };

  const applyAbPreset = (mode: 'source' | 'original' | 'converted' | 'mix_preview') => {
    setAbMode(mode);
    setTracks({
      source: { solo: mode === 'source', mute: mode !== 'source' },
      vocals: { solo: mode === 'original', mute: mode !== 'original' },
      inst: { solo: false, mute: mode !== 'mix_preview' },
      converted: { solo: mode === 'converted', mute: mode !== 'converted' && mode !== 'mix_preview' },
      mix: { solo: false, mute: true },
    });
  };

  const applyMixPreset = (p: MixPresetItem) => {
    setMixPresetId(p.id);
    setAutoBalance(Boolean(p.defaults.auto_balance));
    setMusicDucking(Boolean(p.defaults.music_ducking));
    setDuckingDb(p.defaults.ducking_db);
    setClarity(p.defaults.clarity);
    setNaturalness(p.defaults.naturalness);
    setLiveOptimize(true);
    setTracks({
      source: { solo: false, mute: true },
      vocals: { solo: false, mute: Boolean(artifacts.converted_vocal) },
      inst: { solo: false, mute: false },
      converted: { solo: false, mute: !artifacts.converted_vocal },
      mix: { solo: false, mute: true },
    });
  };

  const handleExportMix = async () => {
    const vocalArt = artifacts.converted_vocal || artifacts.vocals;
    if (!project?.id || !vocalArt || !artifacts.instrumental) return;
    stopPlayback();
    setErrorMsg('');
    setBusyAction('mix');
    setJobProgress(5);
    setJobMsg(`正在混音并导出 ${outFormat.toUpperCase()} (${(outSampleRate / 1000).toFixed(1)} kHz)…`);
    try {
      const job = await studioApi.startMixing(project.id, vocalArt.id, artifacts.instrumental.id, {
        preset: mixPresetId,
        vocal_gain_db: vocalDb,
        instrumental_gain_db: instDb,
        auto_balance: autoBalance,
        music_ducking: musicDucking,
        ducking_db: duckingDb,
        clarity,
        naturalness,
        fade_in_ms: fadeInMs,
        fade_out_ms: fadeOutMs,
        auto_loudness: autoLoudness,
        format: outFormat,
        sample_rate: outSampleRate,
      });
      await pollJobUntilDone(job.id, '人声优化混音与导出');
      const arts = await studioApi.listArtifacts(project.id);
      const latest: Partial<Record<Artifact['kind'], Artifact>> = {};
      for (const a of arts) latest[a.kind] = a;
      setArtifacts(latest);
      if (latest.mix) await decodeArtifactToTrack(latest.mix.id, 'mix');
      setCompletedMax(5);
      setTracks({
        source: { solo: false, mute: true },
        vocals: { solo: false, mute: true },
        inst: { solo: false, mute: true },
        converted: { solo: false, mute: true },
        mix: { solo: false, mute: false },
      });
      setJobProgress(100);
      setJobMsg('最终混音成品已生成');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '混音导出失败');
    } finally {
      setBusyAction(null);
    }
  };

  const uvrModels = models.filter((m) => m.engine === 'uvr5');
  const seedModels = models.filter((m) => m.engine === 'seedvc' && m.id !== 'seedvc-realtime');
  const rvcModels = models.filter((m) => m.engine === 'rvc' && m.id !== 'rvc-base-assets');
  const selectedRvcModel = rvcModels.find((m) => m.id === rvcModel) ?? null;
  const rvcBaseAsset = catalogModels.find((m) => m.id === 'rvc-base-assets') ?? null;
  const rvcRuntimeOk = rvcBaseAsset ? rvcBaseAsset.runtime_available !== false : Boolean(runtime.capabilities?.rvc_conversion);
  const rvcBaseAssetsOk = rvcBaseAsset ? rvcBaseAsset.status === 'ready' : true;
  const rvcModelDir = `${storagePaths?.model_root || runtime.model_root || 'models/downloads'}\\rvc`;
  const anySolo = activeLanes.some((l) => tracks[l.key]?.solo);
  const audibleNames = activeLanes
    .filter((l) => (anySolo ? tracks[l.key]?.solo : !tracks[l.key]?.mute))
    .map((l) => l.title);

  const mixMismatch =
    artifacts.mix &&
    ((artifacts.mix.filename || '').toLowerCase().endsWith('.mp3') ? 'mp3' : 'wav') !== outFormat;

  const snippetBand =
    step === 3 && durationSec > 0
      ? {
          startRatio: snipStartSec / durationSec,
          endRatio: Math.min(1, (snipStartSec + snipLenSec) / durationSec),
          ready: Boolean(artifacts.preview),
        }
      : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* 38px Scoped Song Project Bar */}
      <div className="sub-toolbar" style={{ height: 38 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 26, padding: '0 8px', fontSize: 12, color: 'var(--text-primary)' }}
            onClick={() => {
              stopPlayback();
              stopSnip();
              navigate('/projects');
            }}
          >
            <ArrowLeft size={13} /> 项目列表
          </button>
          <span style={{ width: 1, height: 14, background: 'var(--border-medium)' }} />
          {project ? (
            <span
              style={{
                fontSize: 13,
                fontWeight: 600,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: '42vw',
              }}
              title={projectName}
            >
              {projectName}
            </span>
          ) : (
            <input
              className="field-input"
              style={{ width: 240, height: 26 }}
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="输入新建歌曲项目名称"
            />
          )}
          <span className="chip">{project ? STATUS_CN[project.status] ?? project.status : '新建草稿'}</span>
          <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
            {artifacts.source
              ? `${artifacts.source.sample_rate ? `${(artifacts.source.sample_rate / 1000).toFixed(1)} kHz` : '--'} · ${
                  artifacts.source.channels === 2 ? '立体声' : '单声道'
                }`
              : '等待导入原唱'}
          </span>
        </div>

        <button
          type="button"
          className="btn"
          style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
          onClick={() => navigate('/projects/new')}
        >
          <Plus size={12} /> 新建项目
        </button>
      </div>

      {/* 38px Step Toolbar */}
      <div className="sub-toolbar" style={{ height: 38, background: 'var(--bg-void)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {(
            [
              [1, '导入原唱'],
              [2, '分离人声'],
              [3, '选择音色'],
              [4, '对比试听'],
              [5, '混音导出'],
            ] as const
          ).map(([id, label]) => {
            const active = step === id;
            const done = id <= completedMax;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setStep(id)}
                style={{
                  height: 28,
                  padding: '0 10px',
                  border: 'none',
                  borderBottom: active ? '2px solid var(--accent-amber)' : '2px solid transparent',
                  background: 'transparent',
                  color: active ? 'var(--text-primary)' : done ? 'var(--accent-emerald)' : 'var(--text-secondary)',
                  fontSize: 12,
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span className="mono" style={{ fontSize: 11 }}>
                  {done && !active ? '✓' : `0${id}`}
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
        <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
          空格 播放 · ←/→ 5秒 · L 循环
        </span>
      </div>

      {/* Active Job Banner */}
      {busyAction && (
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
              {jobMsg}
            </span>
            <span className="mono" style={{ color: 'var(--accent-amber)' }}>
              {jobProgress}%
            </span>
          </div>
          <div className="hair-bar" style={{ height: 4 }}>
            <div className="hair-bar-fill" style={{ width: `${Math.max(8, jobProgress)}%`, background: 'var(--accent-amber)' }} />
          </div>
        </div>
      )}

      {/* Dynamic Multi-Track DAW Timeline */}
      <section style={{ borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-well)', flexShrink: 0 }}>
        {activeLanes.length === 0 ? (
          <div style={{ height: 56, display: 'grid', placeItems: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
            尚未导入音频 — 在下方拖入原唱歌曲后，将在此按阶段动态生成多轨波形
          </div>
        ) : (
          activeLanes.map((lane) => {
            const tr = tracks[lane.key];
            const muted = anySolo ? !tr.solo : tr.mute;
            return (
              <div
                key={lane.key}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '176px 1fr',
                  borderBottom: '1px solid var(--border-subtle)',
                  opacity: muted ? 0.36 : 1,
                }}
              >
                <div
                  style={{
                    padding: '6px 10px',
                    background: 'var(--bg-panel)',
                    borderRight: '1px solid var(--border-subtle)',
                    borderLeft: `2px solid ${lane.color}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>{lane.title}</div>
                    <div
                      className="mono"
                      style={{ fontSize: 10, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 96 }}
                    >
                      {lane.meta}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      onClick={() =>
                        setTracks((prev) => ({
                          ...prev,
                          [lane.key]: { ...prev[lane.key], solo: !prev[lane.key].solo },
                        }))
                      }
                      style={{
                        width: 22,
                        height: 20,
                        borderRadius: 4,
                        border: '1px solid var(--border-medium)',
                        background: tr.solo ? 'var(--accent-amber)' : 'var(--bg-well)',
                        color: tr.solo ? '#0a0a0c' : 'var(--text-secondary)',
                        fontSize: 10.5,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      S
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTracks((prev) => ({
                          ...prev,
                          [lane.key]: { ...prev[lane.key], mute: !prev[lane.key].mute },
                        }))
                      }
                      style={{
                        width: 22,
                        height: 20,
                        borderRadius: 4,
                        border: '1px solid var(--border-medium)',
                        background: tr.mute ? 'rgba(224,108,117,0.22)' : 'var(--bg-well)',
                        color: tr.mute ? '#f0959c' : 'var(--text-secondary)',
                        fontSize: 10.5,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      M
                    </button>
                  </div>
                </div>
                <TrackLaneCanvas
                  peaks={peaksMap[lane.key] ?? null}
                  color={lane.color}
                  progress={playProgress}
                  snippetBand={snippetBand}
                  onScrub={(r) => {
                    setPlayProgress(r);
                    if (step === 3 && durationSec > 0) {
                      setSnipStartSec(Math.max(0, Math.min(Math.max(0, durationSec - snipLenSec), Math.round(r * durationSec))));
                    }
                    if (playing) startPlaybackAt(r);
                  }}
                />
              </div>
            );
          })
        )}
      </section>

      {/* Main Lower Console (Inspector Left + Master Strip Right) */}
      <section style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 248px' }}>
        <div className="scroll-page" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {errorMsg && (
            <div
              className="studio-panel"
              style={{
                padding: '10px 14px',
                borderColor: 'rgba(224,108,117,0.45)',
                color: '#f0959c',
                fontSize: 12.5,
              }}
            >
              {errorMsg}
            </div>
          )}

          {/* STEP 01 */}
          {step === 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>导入原唱音频</h2>
                <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                  支持 WAV、FLAC、MP3、M4A、OGG、Opus；上传后自动创建项目并生成「原唱母带」音轨
                </p>
              </div>

              <div
                className="studio-panel"
                style={{
                  position: 'relative',
                  overflow: 'hidden',
                  padding: '22px 20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                }}
                onClick={() => sourceInputRef.current?.click()}
              >
                <img
                  src="/assets/dropzone-vinyl-orb.jpg"
                  alt=""
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: 0.35, pointerEvents: 'none' }}
                />
                <div style={{ position: 'relative', zIndex: 1 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 500 }}>
                    {artifacts.source ? '点击替换当前原唱音频' : '点击选择本地原唱歌曲'}
                  </div>
                  <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                    {artifacts.source ? `已上传：${artifacts.source.filename}` : '推荐无损 WAV / FLAC 以获得最佳分离效果'}
                  </div>
                </div>
                <button type="button" className="btn" style={{ position: 'relative', zIndex: 1 }}>
                  <Upload size={14} /> 选择音频
                </button>
                <input
                  ref={sourceInputRef}
                  type="file"
                  accept=".wav,.mp3,.flac,.m4a,.ogg,.opus,audio/*"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    void handleUploadSource(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>

              <div className="kv-grid">
                <div className="kv-box">
                  <div className="kv-k">音频时长</div>
                  <div className="kv-v mono">{durationSec ? fmtTime(durationSec) : '--'}</div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">采样率</div>
                  <div className="kv-v mono">
                    {artifacts.source?.sample_rate ? `${(artifacts.source.sample_rate / 1000).toFixed(1)} kHz` : '--'}
                  </div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">声道</div>
                  <div className="kv-v">
                    {artifacts.source?.channels === 2 ? '立体声' : artifacts.source?.channels === 1 ? '单声道' : '--'}
                  </div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">文件体积</div>
                  <div className="kv-v mono">
                    {artifacts.source?.size_bytes ? `${(artifacts.source.size_bytes / 1024 / 1024).toFixed(1)} MB` : '--'}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 'auto' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!artifacts.source}
                  onClick={() => setStep(2)}
                >
                  下一步：分离人声 <ArrowRight size={13} />
                </button>
              </div>
            </div>
          )}

          {/* STEP 02 */}
          {step === 2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>UVR5 人声与伴奏分离</h2>
                <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                  调用本地 audio-separator GPU 推理，分离完成后上方自动新增「人声干声」与「纯净伴奏」
                </p>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.1fr 1fr', gap: 12 }}>
                <div className="studio-panel" style={{ padding: 12 }}>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>分离模型</div>
                  <select className="field-select" value={sepModel} onChange={(e) => setSepModel(e.target.value)}>
                    {uvrModels.length > 0 ? (
                      uvrModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))
                    ) : (
                      <>
                        <option value="bs-roformer">BS-RoFormer</option>
                        <option value="uvr-mdx-net-inst-hq-5">UVR-MDX-NET-Inst_HQ_5</option>
                      </>
                    )}
                  </select>
                </div>

                <div className="studio-panel" style={{ padding: 12 }}>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>质量预设</div>
                  <div className="seg" style={{ width: '100%' }}>
                    {(
                      [
                        ['vocal_quality', '母带人声'],
                        ['fast_preview', '极速预览'],
                        ['karaoke_clean', '纯净伴奏'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        className={`seg-item ${sepPreset === k ? 'active' : ''}`}
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => setSepPreset(k)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <label className="studio-panel" style={{ padding: '11px 13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}>
                  <span>开启去混响</span>
                  <input type="checkbox" checked={sepDereverb} onChange={(e) => setSepDereverb(e.target.checked)} />
                </label>
                <label className="studio-panel" style={{ padding: '11px 13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}>
                  <span>开启底噪抑制</span>
                  <input type="checkbox" checked={sepDenoise} onChange={(e) => setSepDenoise(e.target.checked)} />
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
                {artifacts.vocals && artifacts.instrumental ? (
                  <>
                    <button type="button" className="btn" disabled={Boolean(busyAction)} onClick={() => void handleSeparation()}>
                      <RefreshCw size={13} /> 重新分离
                    </button>
                    <button type="button" className="btn btn-primary" onClick={() => setStep(3)}>
                      下一步：选择音色 <ArrowRight size={13} />
                    </button>
                  </>
                ) : (
                  <>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {artifacts.source ? '点击开始提取无损人声与伴奏' : '请先在第 01 步导入原唱'}
                    </span>
                    <button
                      type="button"
                      className="btn btn-accent"
                      disabled={!artifacts.source || Boolean(busyAction)}
                      onClick={() => void handleSeparation()}
                    >
                      开始分离人声
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* STEP 03 */}
          {step === 3 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                <div>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                  {conversionEngine === 'rvc' ? 'RVC 目标音色与参数' : 'Seed-VC 目标参考音色与参数'}
                </h2>
                <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                  {conversionEngine === 'rvc'
                    ? '选择本地 .pth 音色模型 → 调整 F0、索引和保护参数 → 先试听片段再执行整首变换'
                    : '上传或一键复用音色库参考干声 → 点击上方时间轴选段试听 → 满意后执行整首变换'}
                </p>
                </div>
                <div className="seg" aria-label="变声引擎">
                  {([['seedvc', 'Seed-VC'], ['rvc', 'RVC']] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={`seg-item ${conversionEngine === id ? 'active' : ''}`}
                      onClick={() => setConversionEngine(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {conversionEngine === 'seedvc' && (
              <div
                className="studio-panel"
                style={{
                  padding: '11px 13px',
                  borderColor: artifacts.reference ? 'var(--accent-amber)' : 'var(--border-medium)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 600 }}>目标参考音频样本</span>
                    <span className="chip">{artifacts.reference ? artifacts.reference.filename : '必填 · 推荐 5–15 秒干声'}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 26, fontSize: 12 }}
                      onClick={() => refInputRef.current?.click()}
                    >
                      <Upload size={12} /> 上传参考样本
                    </button>
                    {artifacts.reference && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ height: 26, padding: '0 6px' }}
                        onClick={() => setArtifacts((prev) => ({ ...prev, reference: undefined }))}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                    <input
                      ref={refInputRef}
                      type="file"
                      accept="audio/*"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        void handleUploadRef(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>

                {vaultRefs.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>音色库快捷复用：</span>
                    {vaultRefs.slice(0, 5).map((v) => (
                      <button
                        key={v.artifact_id}
                        type="button"
                        className="btn"
                        style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                        onClick={() => void handleReuseVaultRef(v)}
                      >
                        {v.pinned ? '★ ' : ''}{v.display_name || v.filename.replace(/\.[^.]+$/, '')}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              )}

              {conversionEngine === 'rvc' && (
                <div
                  className="studio-panel"
                  style={{
                    padding: '10px 13px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                    borderColor: !rvcRuntimeOk || !rvcBaseAssetsOk ? 'rgba(217,155,67,0.4)' : 'var(--border-subtle)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
                    <span className={`status-dot ${rvcRuntimeOk && rvcBaseAssetsOk && rvcModels.length > 0 ? 'green' : ''}`} />
                    {!rvcBaseAssetsOk ? (
                      <span style={{ color: 'var(--accent-amber)' }}>
                        缺少 RVC 基础推理资源（Hubert + RMVPE），请先在「模型管理」一键下载或手动导入
                      </span>
                    ) : !rvcRuntimeOk ? (
                      <span style={{ color: '#f0959c' }}>
                        未检测到 RVC 独立 Python 环境（rvc-python），可前往「模型管理」一键安装
                      </span>
                    ) : rvcModels.length === 0 ? (
                      <span style={{ color: 'var(--text-secondary)' }}>
                        RVC 引擎已就绪，将个人 <span className="mono">.pth / .index</span> 音色放入目录后刷新即可使用
                      </span>
                    ) : (
                      <span style={{ color: 'var(--text-secondary)' }}>
                        RVC 引擎已就绪 · 检测到 {rvcModels.length} 个本地音色模型
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {(!rvcBaseAssetsOk || !rvcRuntimeOk) && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
                        onClick={() => navigate('/models?category=rvc')}
                      >
                        {!rvcRuntimeOk ? '前往一键安装环境' : '前往补齐基础资源'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
                      onClick={() => setShowRvcImport(true)}
                    >
                      <Upload size={12} /> 导入 .pth / .zip
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
                      onClick={() => void openFolderDesktop(rvcModelDir)}
                    >
                      <FolderOpen size={12} /> 打开目录
                    </button>
                  </div>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 10 }}>
                <div className="studio-panel" style={{ padding: '9px 12px' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                    {conversionEngine === 'rvc' ? 'RVC .pth 音色模型' : 'Seed-VC 推理权重'}
                  </div>
                  {conversionEngine === 'rvc' ? (
                    <select className="field-select" value={rvcModel} onChange={(e) => setRvcModel(e.target.value)}>
                      {rvcModels.length > 0 ? (
                        rvcModels.map((m) => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))
                      ) : (
                        <option value="">请先把 .pth 模型放入 models/downloads/rvc</option>
                      )}
                    </select>
                  ) : (
                    <select className="field-select" value={seedModel} onChange={(e) => setSeedModel(e.target.value)}>
                      {seedModels.length > 0 ? (
                        seedModels.map((m) => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))
                      ) : (
                        <>
                          <option value="seedvc-base-f0">Seed-VC Whisper Base F0（歌声 F0 推荐）</option>
                          <option value="seedvc-small-wavenet">Seed-VC Whisper Small</option>
                        </>
                      )}
                    </select>
                  )}
                </div>
                {conversionEngine === 'rvc' ? (
                  <div className="studio-panel" style={{ padding: '9px 12px' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>F0 基频算法</div>
                    <select className="field-select" value={rvcF0Method} onChange={(e) => setRvcF0Method(e.target.value as typeof rvcF0Method)}>
                      <option value="rmvpe">RMVPE（歌声推荐）</option>
                      <option value="crepe">CREPE（高精度）</option>
                      <option value="harvest">Harvest</option>
                      <option value="pm">PM</option>
                    </select>
                  </div>
                ) : (
                  <label className="studio-panel" style={{ padding: '10px 13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}>
                    <span style={{ fontSize: 12.5 }}>自动音高匹配（Auto F0）</span>
                    <input type="checkbox" checked={autoF0} onChange={(e) => setAutoF0(e.target.checked)} />
                  </label>
                )}
              </div>

              <div className="studio-well" style={{ padding: '14px 12px', display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}>
                <RotaryKnob label="半音升降" value={pitchShift} min={-12} max={12} step={1} unit=" 半音" accent="amber" onChange={setPitchShift} />
                {conversionEngine === 'rvc' ? (
                  <>
                    <RotaryKnob label="Index Rate" value={rvcIndexRate} min={0} max={1} step={0.05} accent="violet" formatValue={(v) => v.toFixed(2)} onChange={setRvcIndexRate} />
                    <RotaryKnob label="清辅音保护" value={rvcProtect} min={0} max={0.5} step={0.01} accent="cyan" formatValue={(v) => v.toFixed(2)} onChange={setRvcProtect} />
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '4px 6px' }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: selectedRvcModel?.index_model_id ? 'pointer' : 'not-allowed', opacity: selectedRvcModel?.index_model_id ? 1 : 0.45 }}>
                        <input
                          type="checkbox"
                          checked={Boolean(selectedRvcModel?.index_model_id && rvcUseIndex)}
                          disabled={!selectedRvcModel?.index_model_id}
                          onChange={(e) => setRvcUseIndex(e.target.checked)}
                        />
                        <span>{selectedRvcModel?.index_model_id ? (rvcUseIndex ? '已启用索引' : '已关闭索引') : '无配套索引'}</span>
                      </label>
                      <span
                        className="mono"
                        style={{ fontSize: 10.5, color: 'var(--text-muted)', maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                        title={selectedRvcModel?.index_model_id ?? '该 .pth 模型未检测到配套 .index 文件'}
                      >
                        {selectedRvcModel?.index_model_id ? selectedRvcModel.index_model_id : '可选 .index 特征检索'}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <RotaryKnob label="扩散步数" value={stepsCount} min={10} max={100} step={5} unit=" 步" accent="cyan" onChange={setStepsCount} />
                    <RotaryKnob label="语速缩放" value={lengthAdjust} min={0.7} max={1.3} step={0.05} unit="×" accent="violet" onChange={setLengthAdjust} />
                    <RotaryKnob label="引导强度 CFG" value={cfgRate} min={0} max={1.5} step={0.05} accent="cyan" onChange={setCfgRate} />
                  </>
                )}
              </div>

              {/* Snippet Preview Bar */}
              <div className="studio-panel" style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>片段快速试听</span>
                  <span className="chip mono">
                    {fmtTime(snipStartSec)} – {fmtTime(Math.min(durationSec || 60, snipStartSec + snipLenSec))}
                  </span>
                  <div className="seg">
                    {([5, 10, 15] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={`seg-item mono ${snipLenSec === s ? 'active' : ''}`}
                        style={{ height: 20, padding: '0 7px', fontSize: 11 }}
                        onClick={() => setSnipLenSec(s)}
                      >
                        {s}秒
                      </button>
                    ))}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {artifacts.preview && (
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 26, fontSize: 12 }}
                      onClick={() => {
                        if (snipPlaying) {
                          stopSnip();
                        } else {
                          stopPlayback();
                          if (!snipAudioRef.current) {
                            snipAudioRef.current = new Audio();
                            snipAudioRef.current.onended = () => setSnipPlaying(false);
                          }
                          snipAudioRef.current.src = studioApi.artifactDownloadUrl(artifacts.preview!.id);
                          void snipAudioRef.current.play().then(() => setSnipPlaying(true));
                        }
                      }}
                    >
                      {snipPlaying ? <Pause size={12} /> : <Play size={12} />} {snipPlaying ? '暂停试听' : '播放试听片段'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 26, fontSize: 12 }}
                    disabled={!artifacts.vocals || (conversionEngine === 'seedvc' && !artifacts.reference) || (conversionEngine === 'rvc' && !rvcModel) || Boolean(busyAction)}
                    onClick={() => void handleSnippetPreview()}
                  >
                    生成试听片段（{snipLenSec}秒）
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
                {artifacts.converted_vocal ? (
                  <>
                    <button
                      type="button"
                      className="btn"
                      disabled={Boolean(busyAction)}
                      onClick={() => void handleFullConversion()}
                    >
                      <RefreshCw size={13} /> 重新变换整首
                    </button>
                    <button type="button" className="btn btn-primary" onClick={() => setStep(4)}>
                      继续对比试听 <ArrowRight size={13} />
                    </button>
                  </>
                ) : (
                  <>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {!artifacts.vocals
                        ? '请先完成第 02 步人声分离'
                        : conversionEngine === 'seedvc' && !artifacts.reference
                          ? '请先上传或复用参考样本'
                          : conversionEngine === 'rvc' && !rvcModel
                            ? '请先放入并选择 RVC .pth 音色模型'
                            : '点击开始整首 GPU 人声变换'}
                    </span>
                    <button
                      type="button"
                      className="btn btn-accent"
                      disabled={!artifacts.vocals || (conversionEngine === 'seedvc' && !artifacts.reference) || (conversionEngine === 'rvc' && !rvcModel) || Boolean(busyAction)}
                      onClick={() => void handleFullConversion()}
                    >
                      变换整首人声
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* STEP 04 */}
          {step === 4 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>人声 A/B 盲听对比</h2>
                  <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                    切换下方监听源会自动独奏对应真实音轨，按空格键即可实时播放对比
                  </p>
                </div>
                <div className="seg">
                  {(
                    [
                      ['source', '原唱'],
                      ['original', 'A · 原始人声'],
                      ['converted', 'B · 变声人声'],
                      ['mix_preview', '人声 + 伴奏'],
                    ] as const
                  ).map(([id, lbl]) => (
                    <button
                      key={id}
                      type="button"
                      className={`seg-item ${abMode === id ? 'active' : ''}`}
                      onClick={() => applyAbPreset(id)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="kv-grid">
                <div className="kv-box">
                  <div className="kv-k">当前监听</div>
                  <div className="kv-v">{audibleNames.join(' + ') || '静音'}</div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">变声产物</div>
                  <div className="kv-v mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {artifacts.converted_vocal?.filename ?? '--'}
                  </div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">采样率</div>
                  <div className="kv-v mono">
                    {artifacts.converted_vocal?.sample_rate ? `${(artifacts.converted_vocal.sample_rate / 1000).toFixed(1)} kHz` : '--'}
                  </div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">音频时长</div>
                  <div className="kv-v mono">{durationSec ? fmtTime(durationSec) : '--'}</div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn" onClick={() => setStep(3)}>
                    返回调整参数
                  </button>
                  {artifacts.converted_vocal && (
                    <a
                      className="btn"
                      href={studioApi.artifactDownloadUrl(artifacts.converted_vocal.id)}
                      download={artifacts.converted_vocal.filename}
                    >
                      <Download size={13} /> 下载变声干声
                    </a>
                  )}
                </div>
                <button type="button" className="btn btn-primary" onClick={() => setStep(5)}>
                  下一步：混音导出 <ArrowRight size={13} />
                </button>
              </div>
            </div>
          )}

          {/* STEP 05 */}
          {step === 5 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>人声优化与混音导出</h2>
                  <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                    支持整首实时边播边调：点下方播放全曲，切换预设或拖动滑杆均为 0 延迟实时生效
                  </p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div className="seg">
                    <button
                      type="button"
                      className={`seg-item ${liveOptimize ? 'active' : ''}`}
                      onClick={() => setLiveOptimize(true)}
                    >
                      实时优化生效
                    </button>
                    <button
                      type="button"
                      className={`seg-item ${!liveOptimize ? 'active' : ''}`}
                      onClick={() => setLiveOptimize(false)}
                    >
                      原始直混对比
                    </button>
                  </div>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                    <input type="checkbox" checked={autoLoudness} onChange={(e) => setAutoLoudness(e.target.checked)} /> 自动响度
                  </label>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                {mixPresets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyMixPreset(p)}
                    style={{
                      textAlign: 'left',
                      padding: '9px 11px',
                      borderRadius: 7,
                      border: mixPresetId === p.id ? '1px solid var(--accent-amber)' : '1px solid var(--border-medium)',
                      background: mixPresetId === p.id ? 'rgba(217,155,67,0.08)' : 'var(--bg-panel)',
                      color: 'var(--text-primary)',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>{p.name}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>{p.description}</div>
                  </button>
                ))}
              </div>

              <div className="studio-panel" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>人声融合精调</span>
                  <div style={{ display: 'flex', gap: 14 }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                      <input type="checkbox" checked={autoBalance} onChange={(e) => setAutoBalance(e.target.checked)} /> 自动音量平衡
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                      <input type="checkbox" checked={musicDucking} onChange={(e) => setMusicDucking(e.target.checked)} /> 音乐自动退后
                    </label>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                      <span>人声清晰度</span>
                      <span className="mono">{Math.round(clarity * 100)}%</span>
                    </div>
                    <input type="range" min={0} max={1} step={0.01} value={clarity} onChange={(e) => setClarity(Number(e.target.value))} style={{ width: '100%' }} />
                  </div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                      <span>自然空间感</span>
                      <span className="mono">{Math.round(naturalness * 100)}%</span>
                    </div>
                    <input type="range" min={0} max={1} step={0.01} value={naturalness} onChange={(e) => setNaturalness(Number(e.target.value))} style={{ width: '100%' }} />
                  </div>
                  <div style={{ opacity: musicDucking ? 1 : 0.45 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                      <span>伴奏退后深度</span>
                      <span className="mono">{duckingDb.toFixed(1)} dB</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={12}
                      step={0.5}
                      disabled={!musicDucking}
                      value={duckingDb}
                      onChange={(e) => setDuckingDb(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>
                </div>
              </div>

              <div className="studio-well" style={{ padding: '12px', display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}>
                <RotaryKnob label="人声增益" value={vocalDb} min={-24} max={24} step={0.5} unit=" dB" accent="amber" onChange={setVocalDb} />
                <RotaryKnob label="伴奏增益" value={instDb} min={-24} max={24} step={0.5} unit=" dB" accent="cyan" onChange={setInstDb} />
                <RotaryKnob label="淡入时长" value={fadeInMs} min={0} max={5000} step={100} unit=" ms" accent="violet" onChange={setFadeInMs} />
                <RotaryKnob label="淡出时长" value={fadeOutMs} min={0} max={5000} step={100} unit=" ms" accent="cyan" onChange={setFadeOutMs} />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: 10 }}>
                <div className="studio-panel" style={{ padding: 10 }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>输出格式</div>
                  <div className="seg" style={{ width: '100%' }}>
                    {(
                      [
                        ['wav', 'WAV 无损母带'],
                        ['mp3', 'MP3'],
                      ] as const
                    ).map(([f, lbl]) => (
                      <button
                        key={f}
                        type="button"
                        className={`seg-item ${outFormat === f ? 'active' : ''}`}
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => setOutFormat(f)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="studio-panel" style={{ padding: 10 }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>输出采样率</div>
                  <div className="seg" style={{ width: '100%' }}>
                    {([22050, 44100, 48000] as const).map((sr) => (
                      <button
                        key={sr}
                        type="button"
                        className={`seg-item mono ${outSampleRate === sr ? 'active' : ''}`}
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => setOutSampleRate(sr)}
                      >
                        {(sr / 1000).toFixed(sr === 22050 ? 2 : 1)} kHz
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginTop: 'auto', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {artifacts.mix && (
                    <a
                      className="btn"
                      href={studioApi.artifactDownloadUrl(artifacts.mix.id)}
                      download={artifacts.mix.filename}
                    >
                      <Download size={13} /> 下载上次成品（{artifacts.mix.filename}）
                    </a>
                  )}
                  {mixMismatch && (
                    <span style={{ fontSize: 11.5, color: 'var(--accent-amber)' }}>
                      已改选 {outFormat.toUpperCase()}，点击右侧按钮重新导出
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!artifacts.instrumental || (!artifacts.converted_vocal && !artifacts.vocals) || Boolean(busyAction)}
                  onClick={() => void handleExportMix()}
                >
                  <Download size={13} /> 混音并导出 {outFormat.toUpperCase()}（{(outSampleRate / 1000).toFixed(outSampleRate === 22050 ? 2 : 1)} kHz）
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Master Strip */}
        <aside
          style={{
            borderLeft: '1px solid var(--border-subtle)',
            background: 'var(--bg-canvas)',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)' }}>
            <span>主输出电平</span>
            <span className="mono" style={{ color: 'var(--text-muted)' }}>实时监听</span>
          </div>
          <VuMeter leftLevel={vu[0]} rightLevel={vu[1]} />
          <div className="studio-panel" style={{ padding: 11, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-secondary)', marginBottom: 4 }}>
                <span>人声平衡</span>
                <span className="mono">{vocalDb > 0 ? `+${vocalDb.toFixed(1)}` : vocalDb.toFixed(1)} dB</span>
              </div>
              <input type="range" min={-24} max={24} step={0.5} value={vocalDb} onChange={(e) => setVocalDb(Number(e.target.value))} style={{ width: '100%' }} />
            </div>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-secondary)', marginBottom: 4 }}>
                <span>伴奏平衡</span>
                <span className="mono">{instDb > 0 ? `+${instDb.toFixed(1)}` : instDb.toFixed(1)} dB</span>
              </div>
              <input type="range" min={-24} max={24} step={0.5} value={instDb} onChange={(e) => setInstDb(Number(e.target.value))} style={{ width: '100%' }} />
            </div>
          </div>

          <div className="studio-panel" style={{ padding: 11, marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
              <span style={{ color: 'var(--text-secondary)' }}>推理引擎状态</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span className={`status-dot ${busyAction ? '' : 'green'}`} />
                {busyAction ? '运行中' : '就绪'}
              </span>
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{jobMsg}</div>
            <div className="hair-bar">
              <div className="hair-bar-fill" style={{ width: `${busyAction ? jobProgress : 100}%`, background: busyAction ? 'var(--accent-amber)' : 'var(--text-primary)' }} />
            </div>
          </div>
        </aside>
      </section>

      {/* Scoped Bottom Music Playback Dock (Mounted ONLY inside opened song project!) */}
      <footer className="player-dock" aria-label="项目底部播放栏">
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {artifacts.source?.filename ?? projectName}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {activeLanes.length === 0
              ? '等待导入原唱音频'
              : `监听中：${audibleNames.join(' + ') || '静音'}${step === 5 && liveOptimize ? ' · 实时优化中' : ''}`}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, maxWidth: 620, width: '100%', margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ width: 26, height: 24, padding: 0 }}
              title="回到开头"
              onClick={() => {
                setPlayProgress(0);
                if (playing) startPlaybackAt(0);
              }}
            >
              <SkipBack size={13} />
            </button>
            <button
              type="button"
              className={playing ? 'btn btn-accent' : 'btn btn-primary'}
              style={{ width: 32, height: 26, padding: 0 }}
              title="播放 / 暂停（空格）"
              onClick={togglePlayback}
            >
              {playing ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ width: 26, height: 24, padding: 0 }}
              title="停止"
              onClick={() => {
                stopPlayback();
                setPlayProgress(0);
              }}
            >
              <Square size={11} />
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              style={{
                width: 26,
                height: 24,
                padding: 0,
                color: loopEnabled ? 'var(--accent-amber)' : undefined,
              }}
              title="循环播放（L）"
              onClick={() => setLoopEnabled((v) => !v)}
            >
              <Repeat size={13} />
            </button>
          </div>

          <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)', width: 46, textAlign: 'center' }}>
              {fmtTime(playProgress * durationSec, true)}
            </span>
            <input
              type="range"
              min={0}
              max={1000}
              value={Math.round(playProgress * 1000)}
              onChange={(e) => {
                const r = Number(e.target.value) / 1000;
                setPlayProgress(r);
                if (playing) startPlaybackAt(r);
              }}
              style={{ flex: 1 }}
              aria-label="播放进度"
            />
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', width: 46, textAlign: 'center' }}>
              {fmtTime(durationSec, true)}
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
          <Volume2 size={14} color="var(--text-secondary)" />
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(masterVol * 100)}
            onChange={(e) => setMasterVol(Number(e.target.value) / 100)}
            style={{ width: 82 }}
            aria-label="监听音量"
          />
          <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', width: 32, textAlign: 'right' }}>
            {Math.round(masterVol * 100)}%
          </span>
        </div>
      </footer>

      <ModelImportModal
        open={showRvcImport}
        defaultEngine="rvc"
        lockEngine
        onClose={() => setShowRvcImport(false)}
        onImported={async ({ model }) => {
          const [m, cat] = await Promise.all([studioApi.listModels(), studioApi.listModelCatalog()]);
          if (m) setModels(m);
          if (cat) setCatalogModels(cat);
          if (model?.id) setRvcModel(model.id);
        }}
      />
    </div>
  );
};
