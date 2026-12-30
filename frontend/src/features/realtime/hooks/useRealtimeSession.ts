import { useCallback, useEffect, useRef, useState } from 'react';
import { studioApi } from '@/api/client';
import { RealtimeHotkeyClient } from '@/api/realtime';
import { useAudioDevices } from '@/hooks/useAudioDevices';
import { useReferenceVault } from '@/hooks/useReferenceVault';
import { useModelStore } from '@/stores/modelStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type {
  Artifact,
  ModelItem,
  RealtimeCapabilities,
  RealtimeEffectsConfig,
  RealtimeMetricsEvent,
  RealtimeRecordedEvent,
  RealtimeTuneResult,
  RealtimeVstListResponse,
  RvcRealtimeStartRequest,
} from '@/types/api';
import {
  realtimeApi,
  RvcRealtimeSession,
  SeedVcRealtimeSession,
  type RealtimeSession,
} from '../api';
import {
  applyOutputSinkId,
  createOutputAudioScheduler,
  disposeRealtimeAudioRuntime,
} from '../audio/audioRuntime';
import { createCaptureNode, createInputBlockProcessor } from '../audio/captureWorklet';
import type { RealtimeScenePreset } from '../components/EffectsPresetPanel';
import type { RealtimeRecordingEntry } from '../components/RealtimeRecorderPanel';
import type { RealtimeAudioRuntime, RealtimeEngine, RealtimeParamsState } from '../types';
import { useMicProbe } from './useMicProbe';

const STORAGE_KEY_EFFECTS = 'svs_rt_effects_v1';
const STORAGE_KEY_PRESETS = 'svs_rt_custom_presets_v1';

const NON_FATAL_COMMAND_ERROR_CODES = new Set([
  'INVALID_COMMAND',
  'EFFECTS_FAILED',
  'RECORD_FAILED',
]);

const INITIAL_PARAMS: RealtimeParamsState = {
  engine: 'seedvc',
  blockTime: 180,
  crossfade: 40,
  rvcContextMs: 800,
  diffusionSteps: 6,
  maxRefSec: 3,
  rvcPitchShift: 0,
  rvcIndexRate: 0.75,
  rvcF0Method: 'rmvpe',
};

const DEFAULT_EFFECTS: RealtimeEffectsConfig = {
  denoise: 0,
  low_db: 0,
  mid_db: 0,
  high_db: 0,
  compression: 0,
  reverb: 0,
  delay: 0,
  space: 0,
  distortion: 0,
  style: 'clean',
  vst_id: null,
  vst_bypass: false,
};

const BUILTIN_PRESETS: RealtimeScenePreset[] = [
  {
    id: 'builtin_clean',
    name: '清澈原声',
    builtin: true,
    effects: { ...DEFAULT_EFFECTS },
  },
  {
    id: 'builtin_game',
    name: '游戏开黑',
    builtin: true,
    effects: {
      ...DEFAULT_EFFECTS,
      denoise: 0.45,
      low_db: -1.5,
      mid_db: 2.5,
      high_db: 1.5,
      compression: 0.4,
      reverb: 0.05,
    },
  },
  {
    id: 'builtin_stream',
    name: '直播主持',
    builtin: true,
    effects: {
      ...DEFAULT_EFFECTS,
      denoise: 0.35,
      low_db: 1.5,
      mid_db: 1.5,
      high_db: 2,
      compression: 0.5,
      reverb: 0.14,
      space: 0.12,
    },
  },
  {
    id: 'builtin_chat',
    name: '语音聊天',
    builtin: true,
    effects: {
      ...DEFAULT_EFFECTS,
      denoise: 0.5,
      low_db: -1,
      mid_db: 1.5,
      high_db: 0.5,
      compression: 0.3,
    },
  },
  {
    id: 'builtin_record',
    name: '棚内录音',
    builtin: true,
    effects: {
      ...DEFAULT_EFFECTS,
      denoise: 0.15,
      low_db: 0.5,
      mid_db: 0.5,
      high_db: 1,
      compression: 0.35,
      reverb: 0.1,
    },
  },
  {
    id: 'builtin_sing',
    name: '实时唱歌',
    builtin: true,
    effects: {
      ...DEFAULT_EFFECTS,
      denoise: 0.15,
      low_db: 1,
      mid_db: 1,
      high_db: 2.5,
      compression: 0.45,
      reverb: 0.32,
      delay: 0.12,
      space: 0.25,
    },
  },
];

function loadSavedEffects(): RealtimeEffectsConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_EFFECTS);
    if (!raw) return { ...DEFAULT_EFFECTS };
    const parsed = JSON.parse(raw) as Partial<RealtimeEffectsConfig>;
    return { ...DEFAULT_EFFECTS, ...parsed };
  } catch {
    return { ...DEFAULT_EFFECTS };
  }
}

function loadCustomPresets(): RealtimeScenePreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PRESETS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RealtimeScenePreset[];
    return Array.isArray(parsed)
      ? parsed.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
      : [];
  } catch {
    return [];
  }
}

function storageParentDir(storageKey: string): string {
  const normalized = (storageKey || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = normalized.lastIndexOf('/');
  return idx > 0 ? normalized.slice(0, idx) : normalized;
}

function pairRecordingArtifacts(artifacts: Artifact[]): RealtimeRecordingEntry[] {
  const groups = new Map<string, { raw?: Artifact; processed?: Artifact }>();
  for (const art of artifacts) {
    if (art.kind !== 'recording') continue;
    const parent = storageParentDir(art.storage_key || '');
    if (!parent) continue;
    const lowerName = (art.filename || '').toLowerCase();
    const lowerKey = (art.storage_key || '').replace(/\\/g, '/').toLowerCase();
    const bucket = groups.get(parent) ?? {};
    if (lowerName === 'raw.wav' || lowerKey.endsWith('/raw.wav')) {
      bucket.raw = art;
    } else if (lowerName === 'processed.wav' || lowerKey.endsWith('/processed.wav')) {
      bucket.processed = art;
    }
    groups.set(parent, bucket);
  }

  const pairs: RealtimeRecordingEntry[] = [];
  for (const { raw, processed } of groups.values()) {
    if (!raw || !processed) continue;
    const ts = processed.created_at || raw.created_at;
    pairs.push({
      id: `${raw.id}:${processed.id}`,
      createdAt: ts ? new Date(ts).toLocaleTimeString() : new Date().toLocaleTimeString(),
      rawArtifactId: raw.id,
      processedArtifactId: processed.id,
      durationMs: processed.duration_ms ?? raw.duration_ms ?? 0,
      compensationMs: 0,
      recovered: true,
    });
  }
  return pairs;
}

export function useRealtimeSession() {
  const { addVoice } = useModelStore();
  const { runtime, probeBackend } = useSettingsStore();
  const { inputDevices, outputDevices, refreshDevices } = useAudioDevices();
  const { items: vaultRefs } = useReferenceVault();

  const [params, setParams] = useState<RealtimeParamsState>(INITIAL_PARAMS);
  const [enabled, setEnabled] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startingStage, setStartingStage] = useState('');
  const [startingElapsedSec, setStartingElapsedSec] = useState(0);
  const [monitor, setMonitor] = useState(true);

  const [gateEnabled, setGateEnabled] = useState(true);
  const [gateThresholdDb, setGateThresholdDb] = useState(-42);
  const [inputDb, setInputDb] = useState(-60);
  const [gateOpen, setGateOpen] = useState(false);

  const [inferMs, setInferMs] = useState(96);
  const [effectsMs, setEffectsMs] = useState(0);
  const [vstMs, setVstMs] = useState(0);
  const [vstLatencySamples, setVstLatencySamples] = useState(0);
  const [vstError, setVstError] = useState<string | null>(null);
  const [droppedBlocks, setDroppedBlocks] = useState(0);
  const [vu, setVu] = useState<[number, number]>([0.1, 0.1]);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [statusText, setStatusText] = useState('未启动');
  const [errorMessage, setErrorMessage] = useState('');

  const [referenceArtifactId, setReferenceArtifactId] = useState<string | null>(null);
  const [referenceName, setReferenceName] = useState('未上传实时参考音频');
  const [uploadingReference, setUploadingReference] = useState(false);

  const [selectedInputId, setSelectedInputId] = useState('');
  const [selectedOutputId, setSelectedOutputId] = useState('');

  const [capabilities, setCapabilities] = useState<RealtimeCapabilities | null>(null);
  const [realtimeModels, setRealtimeModels] = useState<ModelItem[]>([]);
  const [rvcCapabilities, setRvcCapabilities] = useState<RealtimeCapabilities | null>(null);
  const [rvcModels, setRvcModels] = useState<ModelItem[]>([]);
  const [selectedRealtimeModelId, setSelectedRealtimeModelId] = useState('');

  // Live RVC pitch-shift runtime state
  const [rvcPitchSupported, setRvcPitchSupported] = useState<boolean | undefined>(undefined);
  const [appliedRvcPitchShift, setAppliedRvcPitchShift] = useState<number | null>(null);

  // Live FX, Presets & VST3
  const [effects, setEffects] = useState<RealtimeEffectsConfig>(loadSavedEffects);
  const [customPresets, setCustomPresets] = useState<RealtimeScenePreset[]>(loadCustomPresets);
  const [activePresetId, setActivePresetId] = useState<string>('builtin_clean');
  const [effectsActive, setEffectsActive] = useState(false);
  const [vstInfo, setVstInfo] = useState<RealtimeVstListResponse | null>(null);
  const [loadingVst, setLoadingVst] = useState(false);

  // Dual-track Recording
  const [recording, setRecording] = useState(false);
  const [compensationMs, setCompensationMs] = useState(0);
  const [recordings, setRecordings] = useState<RealtimeRecordingEntry[]>([]);

  // Global Hotkeys & Bypass / PTT
  const [bypassed, setBypassed] = useState(false);
  const [pttMode, setPttMode] = useState(false);
  const [pttKey, setPttKey] = useState('F8');
  const [nextKey, setNextKey] = useState('Ctrl+F9');
  const [hotkeysConnected, setHotkeysConnected] = useState(false);
  const [hotkeyStatus, setHotkeyStatus] = useState('未启用');

  // Microphone disconnect / recovery state
  const [micDisconnected, setMicDisconnected] = useState(false);
  const [micDeviceRecovered, setMicDeviceRecovered] = useState(false);

  // Auto-tuning & output buffer
  const [bufferMs, setBufferMs] = useState(40);
  const [tuningBusy, setTuningBusy] = useState(false);
  const [tuneRecommendation, setTuneRecommendation] = useState<RealtimeTuneResult | null>(null);
  const [previousTuning, setPreviousTuning] = useState<{ blockTime: number; bufferMs: number } | null>(null);

  const cancelStartRef = useRef(false);
  const stoppingManuallyRef = useRef(false);
  const sessionRef = useRef<RealtimeSession | null>(null);
  const audioRuntimeRef = useRef<RealtimeAudioRuntime | null>(null);
  const hotkeyClientRef = useRef<RealtimeHotkeyClient | null>(null);
  const hotkeyConnSeqRef = useRef(0);
  const pttPressedRef = useRef(false);
  const hotkeysConnectedRef = useRef(false);
  const hotkeysWereConnectedBeforeMicDropRef = useRef(false);
  const micDisconnectedRef = useRef(false);
  const recordingProjectIdRef = useRef<string | null>(null);
  const pendingCloseTimerRef = useRef<number | null>(null);
  const pendingRestartRef = useRef(false);
  const restartTimerRef = useRef<number | null>(null);
  const lastSentEffectsJsonRef = useRef<string | null>(null);
  const rvcPitchSupportedRef = useRef<boolean | undefined>(undefined);
  const desiredRvcPitchRef = useRef<number>(INITIAL_PARAMS.rvcPitchShift);
  const lastSentRvcPitchRef = useRef<number | null>(null);
  const pitchSendTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  // Track which engine's capability defaults have been applied so stopping never overwrites user edits/tuning
  const prevEngineRef = useRef<RealtimeEngine | null>(null);
  const appliedCapsEngineRef = useRef<Record<RealtimeEngine, boolean>>({ seedvc: false, rvc: false });
  const userTouchedTimingRef = useRef(false);

  const gateEnabledRef = useRef(gateEnabled);
  const gateThresholdDbRef = useRef(gateThresholdDb);
  const effectsRef = useRef(effects);
  const bypassedRef = useRef(bypassed);
  const pttModeRef = useRef(pttMode);
  const recordingRef = useRef(recording);
  const compensationMsRef = useRef(compensationMs);
  const bufferMsRef = useRef(bufferMs);
  const enabledRef = useRef(enabled);
  const startingRef = useRef(starting);
  const paramsRef = useRef(params);
  const activeModelsRef = useRef<ModelItem[]>([]);
  const selectedModelIdRef = useRef(selectedRealtimeModelId);
  const vaultRefsRef = useRef(vaultRefs);
  const referenceArtifactIdRef = useRef(referenceArtifactId);

  gateEnabledRef.current = gateEnabled;
  gateThresholdDbRef.current = gateThresholdDb;
  effectsRef.current = effects;
  bypassedRef.current = bypassed;
  pttModeRef.current = pttMode;
  recordingRef.current = recording;
  compensationMsRef.current = compensationMs;
  bufferMsRef.current = bufferMs;
  enabledRef.current = enabled;
  startingRef.current = starting;
  paramsRef.current = params;
  selectedModelIdRef.current = selectedRealtimeModelId;
  vaultRefsRef.current = vaultRefs;
  referenceArtifactIdRef.current = referenceArtifactId;
  hotkeysConnectedRef.current = hotkeysConnected;
  micDisconnectedRef.current = micDisconnected;
  rvcPitchSupportedRef.current = rvcPitchSupported;

  const activeCapabilities = params.engine === 'rvc' ? rvcCapabilities : capabilities;
  const activeModels = params.engine === 'rvc' ? rvcModels : realtimeModels;
  activeModelsRef.current = activeModels;

  const allPresets = [...BUILTIN_PRESETS, ...customPresets];

  const clearPitchRuntimeState = useCallback(() => {
    if (pitchSendTimerRef.current !== null) {
      window.clearTimeout(pitchSendTimerRef.current);
      pitchSendTimerRef.current = null;
    }
    rvcPitchSupportedRef.current = undefined;
    lastSentRvcPitchRef.current = null;
    setRvcPitchSupported(undefined);
    setAppliedRvcPitchShift(null);
  }, []);

  const scheduleLiveRvcPitchCommand = useCallback((nextPitch: number) => {
    desiredRvcPitchRef.current = nextPitch;
    if (
      !enabledRef.current ||
      paramsRef.current.engine !== 'rvc' ||
      rvcPitchSupportedRef.current !== true ||
      !sessionRef.current
    ) {
      return;
    }
    if (pitchSendTimerRef.current !== null) {
      window.clearTimeout(pitchSendTimerRef.current);
    }
    pitchSendTimerRef.current = window.setTimeout(() => {
      pitchSendTimerRef.current = null;
      const activeSession = sessionRef.current;
      if (
        !activeSession ||
        !enabledRef.current ||
        paramsRef.current.engine !== 'rvc' ||
        rvcPitchSupportedRef.current !== true
      ) {
        return;
      }
      const target = desiredRvcPitchRef.current;
      if (target === lastSentRvcPitchRef.current) return;
      if (activeSession.sendCommand({ type: 'pitch', pitch_shift: target })) {
        lastSentRvcPitchRef.current = target;
      }
    }, 35);
  }, []);

  const updateParams = useCallback(
    (patch: Partial<RealtimeParamsState>) => {
      if (patch.blockTime !== undefined || patch.crossfade !== undefined || patch.rvcContextMs !== undefined) {
        userTouchedTimingRef.current = true;
      }
      if (patch.rvcPitchShift !== undefined) {
        const clampedPitch = Math.max(-24, Math.min(24, Math.round(patch.rvcPitchShift)));
        patch = { ...patch, rvcPitchShift: clampedPitch };
        scheduleLiveRvcPitchCommand(clampedPitch);
      }
      setParams((prev) => ({ ...prev, ...patch }));
    },
    [scheduleLiveRvcPitchCommand],
  );

  const mergeRecordingEntries = useCallback((incoming: RealtimeRecordingEntry[]) => {
    if (incoming.length === 0) return;
    setRecordings((prev) => {
      const seen = new Set(prev.map((item) => `${item.rawArtifactId}:${item.processedArtifactId}`));
      const additions = incoming.filter((item) => !seen.has(`${item.rawArtifactId}:${item.processedArtifactId}`));
      if (additions.length === 0) return prev;
      return [...additions, ...prev];
    });
  }, []);

  const recoverSavedRecordings = useCallback(async () => {
    try {
      const projectIds: string[] = [];
      if (recordingProjectIdRef.current) {
        projectIds.push(recordingProjectIdRef.current);
      } else {
        const res = await studioApi.listProjects(1, 10);
        for (const p of res.items ?? []) {
          if (p.mode === 'realtime_conversion') projectIds.push(p.id);
        }
      }
      if (projectIds.length === 0) return;

      const found: RealtimeRecordingEntry[] = [];
      for (const pid of projectIds.slice(0, 3)) {
        try {
          const arts = await studioApi.listArtifacts(pid, true);
          found.push(...pairRecordingArtifacts(arts));
        } catch {
          // Ignore unreachable project
        }
      }
      if (!mountedRef.current) return;
      if (found.length > 0) {
        mergeRecordingEntries(found);
      }
    } catch {
      // Ignore recovery lookup failures
    }
  }, [mergeRecordingEntries]);

  // Persist effects and custom presets in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_EFFECTS, JSON.stringify(effects));
    } catch {
      // Ignore quota errors.
    }
  }, [effects]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PRESETS, JSON.stringify(customPresets));
    } catch {
      // Ignore quota errors.
    }
  }, [customPresets]);

  // Send live effects update ONLY when effects actually change after ready (avoid duplicate initial send)
  useEffect(() => {
    if (!enabled || !sessionRef.current) return;
    const serialized = JSON.stringify(effects);
    if (serialized === lastSentEffectsJsonRef.current) return;
    if (sessionRef.current.sendCommand({ type: 'effects', effects })) {
      lastSentEffectsJsonRef.current = serialized;
    }
  }, [effects, enabled]);

  const updateEffects = useCallback((patch: Partial<RealtimeEffectsConfig>) => {
    setEffects((prev) => ({ ...prev, ...patch }));
    setActivePresetId('');
  }, []);

  const selectPreset = useCallback((preset: RealtimeScenePreset) => {
    setEffects((prev) => ({
      ...DEFAULT_EFFECTS,
      ...preset.effects,
      vst_id: prev.vst_id ?? preset.effects.vst_id ?? null,
      vst_bypass: prev.vst_bypass ?? preset.effects.vst_bypass ?? false,
    }));
    setActivePresetId(preset.id);
  }, []);

  const saveCustomPreset = useCallback((name: string) => {
    const entry: RealtimeScenePreset = {
      id: `custom_${Date.now().toString(36)}`,
      name,
      effects: { ...effectsRef.current },
    };
    setCustomPresets((prev) => [...prev, entry]);
    setActivePresetId(entry.id);
  }, []);

  const deleteCustomPreset = useCallback((presetId: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== presetId));
    setActivePresetId((cur) => (cur === presetId ? '' : cur));
  }, []);

  const refreshVstPlugins = useCallback(async () => {
    setLoadingVst(true);
    try {
      const info = await studioApi.getRealtimeVstPlugins();
      setVstInfo(info);
    } catch (err) {
      setVstInfo({
        available: false,
        items: [],
        reason: err instanceof Error ? err.message : '无法读取 VST3 插件列表',
      });
    } finally {
      setLoadingVst(false);
    }
  }, []);

  const setBypassEnabled = useCallback((nextBypass: boolean) => {
    setBypassed(nextBypass);
    bypassedRef.current = nextBypass;
    sessionRef.current?.sendCommand({ type: 'bypass', enabled: nextBypass });
  }, []);

  // PTT mode safety: blur forces bypass=true so alt-tabbing never leaves converted voice stuck on
  useEffect(() => {
    const onBlur = () => {
      const wasHeld = pttPressedRef.current;
      pttPressedRef.current = false;
      if (pttModeRef.current || wasHeld) {
        setBypassEnabled(true);
      }
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [setBypassEnabled]);

  const handlePttModeChange = useCallback(
    (nextPtt: boolean) => {
      setPttMode(nextPtt);
      pttModeRef.current = nextPtt;
      if (nextPtt) {
        setBypassEnabled(true);
      }
    },
    [setBypassEnabled],
  );

  const handleProbeLevel = useCallback((db: number, open: boolean) => {
    setInputDb(db);
    setGateOpen(open);
  }, []);

  const { probingMic, startMicProbe, stopMicProbe } = useMicProbe({
    selectedInputId,
    disabled: enabled,
    gateEnabledRef,
    gateThresholdDbRef,
    onLevel: handleProbeLevel,
    onError: setErrorMessage,
  });

  // Load capabilities, engine models, and VST3 plugins once
  useEffect(() => {
    let disposed = false;
    void refreshVstPlugins();
    void Promise.allSettled([
      realtimeApi.getSeedVcCapabilities(),
      realtimeApi.getRvcCapabilities(),
      realtimeApi.listSeedVcModels(),
      realtimeApi.listRvcModels(),
    ]).then(([capRes, rvcCapRes, modelRes, rvcModelRes]) => {
      if (disposed) return;
      const caps = capRes.status === 'fulfilled' ? capRes.value : null;
      const models =
        modelRes.status === 'fulfilled' && modelRes.value
          ? modelRes.value.filter((m) => m.realtime_capable || m.id === 'seedvc-small-wavenet')
          : [];
      const rvcCaps = rvcCapRes.status === 'fulfilled' ? rvcCapRes.value : null;
      const rvcVoiceModels =
        rvcModelRes.status === 'fulfilled' && rvcModelRes.value
          ? rvcModelRes.value.filter((m) => m.id !== 'rvc-base-assets')
          : [];

      setCapabilities(caps);
      setRealtimeModels(models);
      setRvcCapabilities(rvcCaps);
      setRvcModels(rvcVoiceModels);

      if (!userTouchedTimingRef.current && caps) {
        setParams((prev) => ({
          ...prev,
          blockTime: caps.default_block_ms ?? prev.blockTime,
          crossfade: caps.default_crossfade_ms ?? prev.crossfade,
        }));
      }
      setSelectedRealtimeModelId((cur) => {
        if (cur && models.some((m) => m.id === cur)) return cur;
        return caps?.model_id && models.some((m) => m.id === caps.model_id)
          ? caps.model_id
          : models[0]?.id ?? '';
      });
    });

    return () => {
      disposed = true;
    };
  }, [refreshVstPlugins]);

  // Auto-select first vault reference once loaded
  useEffect(() => {
    if (vaultRefs.length > 0 && !referenceArtifactId) {
      setReferenceArtifactId(vaultRefs[0].artifact_id);
      setReferenceName(vaultRefs[0].display_name || vaultRefs[0].filename);
      setStatusText((cur) => (cur === '未启动' ? '已加载参考音色' : cur));
    }
  }, [vaultRefs, referenceArtifactId]);

  // Apply engine defaults ONLY when engine actually switches or capabilities first arrive — NEVER on session stop!
  useEffect(() => {
    const engine = params.engine;
    const engineChanged = prevEngineRef.current !== null && prevEngineRef.current !== engine;
    prevEngineRef.current = engine;

    if (activeModels.length > 0) {
      setSelectedRealtimeModelId((cur) => {
        // Keep current selection if it is still valid for the active engine!
        if (!engineChanged && cur && activeModels.some((m) => m.id === cur)) {
          return cur;
        }
        return activeCapabilities?.model_id && activeModels.some((m) => m.id === activeCapabilities.model_id)
          ? activeCapabilities.model_id
          : activeModels[0]?.id ?? '';
      });
    }

    if (activeCapabilities && (engineChanged || !appliedCapsEngineRef.current[engine])) {
      appliedCapsEngineRef.current[engine] = true;
      if (engineChanged || !userTouchedTimingRef.current) {
        setParams((prev) => ({
          ...prev,
          blockTime: activeCapabilities.default_block_ms ?? prev.blockTime,
          crossfade: activeCapabilities.default_crossfade_ms ?? prev.crossfade,
          rvcContextMs:
            engine === 'rvc' && activeCapabilities.default_context_ms
              ? activeCapabilities.default_context_ms
              : prev.rvcContextMs,
        }));
      }
    }
  }, [activeCapabilities, activeModels, params.engine]);

  // Live monitor gain toggle
  useEffect(() => {
    if (audioRuntimeRef.current) {
      audioRuntimeRef.current.outputGain.gain.value = monitor ? 1 : 0;
    }
  }, [monitor]);

  // Starting elapsed timer
  useEffect(() => {
    if (!starting) {
      setStartingElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setStartingElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [starting]);

  const cleanupAudio = useCallback(async () => {
    const runtimeObj = audioRuntimeRef.current;
    audioRuntimeRef.current = null;
    await disposeRealtimeAudioRuntime(runtimeObj);
  }, []);

  const stopRealtime = useCallback(
    (immediate = false, keepPendingRestart = false) => {
      stoppingManuallyRef.current = true;
      cancelStartRef.current = true;
      lastSentEffectsJsonRef.current = null;
      clearPitchRuntimeState();

      if (!keepPendingRestart) {
        pendingRestartRef.current = false;
        if (restartTimerRef.current !== null) {
          window.clearTimeout(restartTimerRef.current);
          restartTimerRef.current = null;
        }
      }

      if (pendingCloseTimerRef.current !== null) {
        window.clearTimeout(pendingCloseTimerRef.current);
        pendingCloseTimerRef.current = null;
      }

      const activeSession = sessionRef.current;
      sessionRef.current = null;
      const wasRecording = recordingRef.current;

      if (activeSession) {
        activeSession.stop();
        if (!immediate && wasRecording) {
          // Give backend a brief moment to emit final { type: 'recorded' } before closing socket
          pendingCloseTimerRef.current = window.setTimeout(() => {
            pendingCloseTimerRef.current = null;
            activeSession.close();
            void recoverSavedRecordings();
          }, 500);
        } else {
          activeSession.close();
        }
      }

      void cleanupAudio();
      setStarting(false);
      setStartingStage('');
      setEnabled(false);
      setEffectsActive(false);
      setRecording(false);
      setStatusText(keepPendingRestart ? '正在重启实时会话…' : '已停止');
      setLatencyMs(null);
      setVu([0.05, 0.05]);
    },
    [cleanupAudio, clearPitchRuntimeState, recoverSavedRecordings],
  );

  const disconnectHotkeys = useCallback(() => {
    hotkeyConnSeqRef.current += 1;
    hotkeyClientRef.current?.close();
    hotkeyClientRef.current = null;
    setHotkeysConnected(false);
    setHotkeyStatus('未启用');
    const wasHeld = pttPressedRef.current;
    pttPressedRef.current = false;
    if (pttModeRef.current || wasHeld) {
      setBypassEnabled(true);
    }
  }, [setBypassEnabled]);

  const handleMicrophoneDisconnected = useCallback(() => {
    if (stoppingManuallyRef.current || cancelStartRef.current) return;
    if (!sessionRef.current && !audioRuntimeRef.current && !enabledRef.current && !startingRef.current) {
      return;
    }
    hotkeysWereConnectedBeforeMicDropRef.current = hotkeysConnectedRef.current;
    stopRealtime(false, false);
    disconnectHotkeys();
    setMicDisconnected(true);
    setMicDeviceRecovered(false);
    setStatusText('麦克风已断开');
    setErrorMessage(
      '检测到麦克风设备断开，已停止实时会话、释放音频资源并关闭全局热键；重新接入设备后可点击「重新连接设备」恢复。',
    );
    void refreshDevices();
  }, [disconnectHotkeys, refreshDevices, stopRealtime]);

  // Listen to browser audio device changes for mic disconnect fallback & explicit recovery readiness
  useEffect(() => {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.addEventListener) return;
    const onDeviceChange = () => {
      void refreshDevices();
      const activeStream = audioRuntimeRef.current?.stream;
      if (activeStream) {
        const audioTracks = activeStream.getAudioTracks();
        if (audioTracks.length === 0 || audioTracks.every((t) => t.readyState === 'ended')) {
          handleMicrophoneDisconnected();
          return;
        }
      }
      if (micDisconnectedRef.current && mediaDevices.enumerateDevices) {
        void mediaDevices.enumerateDevices().then((devices) => {
          if (!mountedRef.current || !micDisconnectedRef.current) return;
          const hasInput = devices.some((d) => d.kind === 'audioinput');
          if (hasInput) {
            setMicDeviceRecovered(true);
            setStatusText('麦克风设备已恢复，请点击重新连接');
          }
        });
      }
    };
    mediaDevices.addEventListener('devicechange', onDeviceChange);
    return () => mediaDevices.removeEventListener('devicechange', onDeviceChange);
  }, [handleMicrophoneDisconnected, refreshDevices]);

  // Ensure teardown when leaving the page
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hotkeyConnSeqRef.current += 1;
      hotkeyClientRef.current?.close();
      hotkeyClientRef.current = null;
      stopMicProbe();
      stopRealtime(true, false);
    };
  }, [stopMicProbe, stopRealtime]);

  const selectReferenceById = useCallback(
    (artifactId: string) => {
      const match = vaultRefs.find((item) => item.artifact_id === artifactId);
      if (match) {
        setReferenceArtifactId(match.artifact_id);
        setReferenceName(match.display_name || match.filename);
        setStatusText('已选择参考音色');
      } else {
        setReferenceArtifactId(null);
        setReferenceName('未上传实时参考音频');
      }
    },
    [vaultRefs],
  );

  const handleReferenceUpload = useCallback(
    async (file?: File) => {
      if (!file) return;
      setUploadingReference(true);
      setErrorMessage('');
      try {
        const project = await realtimeApi.createRealtimeProject(file.name);
        recordingProjectIdRef.current = project.id;
        const artifact = await realtimeApi.uploadReference(project.id, file);
        const voiceId = 'realtime_' + Date.now().toString(36);
        addVoice({
          id: voiceId,
          name: file.name.replace(/\.[^.]+$/, ''),
          engine: 'seedvc',
          artifact_id: artifact.id,
          sample_rate: artifact.sample_rate ?? 22050,
          tags: ['实时参考', 'Seed-VC'],
          cover_image: '/assets/voice-cover-cyan.jpg',
          accent: 'cyan',
          subtitle: '已上传到本地实时变声会话',
          duration_sec: artifact.duration_ms ? artifact.duration_ms / 1000 : undefined,
          created_at: new Date().toISOString(),
        });
        setReferenceArtifactId(artifact.id);
        setReferenceName(file.name);
        setStatusText('参考音频已就绪');
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : '参考音频上传失败');
      } finally {
        setUploadingReference(false);
      }
    },
    [addVoice],
  );

  const startRealtime = useCallback(async () => {
    if (sessionRef.current || starting) return;
    const engine: RealtimeEngine = params.engine;

    if (engine === 'seedvc' && !referenceArtifactId) {
      setErrorMessage('请先上传一个 Seed-VC 参考音频');
      return;
    }
    if (engine === 'rvc' && !selectedRealtimeModelId) {
      setErrorMessage('请先选择一个 RVC 音色模型');
      return;
    }
    if (activeCapabilities && !activeCapabilities.available) {
      setErrorMessage(
        activeCapabilities.reason ||
          (engine === 'rvc'
            ? '当前后端没有可用的 RVC 实时推理环境，请检查 RVC Python 环境、基础资源和 .pth 音色模型'
            : '当前后端没有可用的 Seed-VC 实时推理环境，请检查 GPU、Seed-VC 权重和专用 Python 环境'),
      );
      setStatusText('实时引擎未就绪');
      return;
    }

    stoppingManuallyRef.current = false;
    cancelStartRef.current = false;
    lastSentEffectsJsonRef.current = null;
    clearPitchRuntimeState();
    setMicDisconnected(false);
    setMicDeviceRecovered(false);
    setErrorMessage('');
    setVstError(null);
    setDroppedBlocks(0);
    setEffectsMs(0);
    setVstMs(0);
    setVstLatencySamples(0);
    stopMicProbe();
    setStarting(true);
    setStartingElapsedSec(0);
    setStartingStage('正在申请麦克风权限并初始化音频通道…');
    setStatusText('正在加载实时模型…');

    try {
      const context = new AudioContext({ sampleRate: 16000 });
      await context.resume();

      const audioConstraints: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (selectedInputId) audioConstraints.deviceId = { exact: selectedInputId };

      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      if (cancelStartRef.current) {
        stream.getTracks().forEach((track) => {
          track.onended = null;
          track.stop();
        });
        await context.close();
        setStarting(false);
        setStartingStage('');
        return;
      }

      stream.getAudioTracks().forEach((track) => {
        track.onended = () => {
          handleMicrophoneDisconnected();
        };
      });

      await refreshDevices();
      await applyOutputSinkId(context, selectedOutputId);

      const muteGain = context.createGain();
      const outputGain = context.createGain();
      muteGain.gain.value = 0;
      outputGain.gain.value = monitor ? 1 : 0;

      const source = context.createMediaStreamSource(stream);
      const session: RealtimeSession =
        engine === 'rvc' ? new RvcRealtimeSession() : new SeedVcRealtimeSession();

      const outputScheduler = createOutputAudioScheduler(context, outputGain, () => bufferMsRef.current);

      const processInput = createInputBlockProcessor({
        sampleRate: context.sampleRate,
        blockTimeMs: params.blockTime,
        getGateEnabled: () => gateEnabledRef.current,
        getGateThresholdDb: () => gateThresholdDbRef.current,
        getRecording: () => recordingRef.current,
        onMeter: (db, levels) => {
          setInputDb(db);
          setVu(levels);
        },
        onGateChange: setGateOpen,
        onBlockReady: (block) => session.sendAudio(block),
        onSilence: () => outputScheduler.reset(),
      });

      const inputNode = await createCaptureNode(context, processInput);

      const sessionRequest =
        engine === 'rvc'
          ? ({
              type: 'start' as const,
              voice_model_id: selectedRealtimeModelId,
              sample_rate: context.sampleRate,
              channels: 1 as const,
              block_ms: params.blockTime,
              crossfade_ms: 0,
              context_ms: params.rvcContextMs,
              right_context_ms: 40,
              f0_method: params.rvcF0Method,
              pitch_shift: Math.max(-24, Math.min(24, Math.round(params.rvcPitchShift))),
              index_rate: params.rvcIndexRate,
              protect: 0.33,
            } satisfies RvcRealtimeStartRequest)
          : {
              type: 'start' as const,
              reference_artifact_id: referenceArtifactId as string,
              voice_model_id: selectedRealtimeModelId || capabilities?.model_id || undefined,
              sample_rate: context.sampleRate,
              channels: 1 as const,
              block_ms: params.blockTime,
              crossfade_ms: params.crossfade,
              diffusion_steps: params.diffusionSteps,
              max_prompt_length: params.maxRefSec,
              fp16: true,
              adaptive_diffusion: true,
            };

      setStartingStage(
        engine === 'rvc'
          ? '正在将 HuBERT / RMVPE 与 RVC 音色模型加载到显存并预热（首次约 15–25 秒）…'
          : '正在加载 Seed-VC 实时权重并预热首帧推理缓存（首次约 8–15 秒）…',
      );

      source.connect(inputNode);
      inputNode.connect(muteGain);
      muteGain.connect(context.destination);
      outputGain.connect(context.destination);
      audioRuntimeRef.current = { context, stream, source, inputNode, muteGain, outputGain };
      sessionRef.current = session;

      session
        .connect(sessionRequest, {
          onAudio: (audio) => outputScheduler.schedule(audio),
          onDroppedBlock: (total) => setDroppedBlocks(total),
          onEvent: (event) => {
            if (event.type === 'metrics') {
              const metrics = event as unknown as RealtimeMetricsEvent;
              const inference = metrics.inference_ms ?? 0;
              setInferMs(inference);
              setEffectsMs(metrics.effects_ms ?? 0);
              setVstMs(metrics.vst_ms ?? 0);
              setVstLatencySamples(metrics.vst_latency_samples ?? 0);
              setVstError(metrics.vst_error ?? null);
              if (engine === 'rvc' && typeof metrics.pitch_shift === 'number') {
                setAppliedRvcPitchShift(Math.round(metrics.pitch_shift));
              }
              setLatencyMs(
                Math.round(
                  params.blockTime +
                    (engine === 'rvc' ? 0 : params.crossfade) +
                    inference +
                    (metrics.effects_ms ?? 0) +
                    (metrics.vst_ms ?? 0) +
                    bufferMsRef.current,
                ),
              );
            } else if (event.type === 'pitch') {
              if (engine === 'rvc' && typeof event.pitch_shift === 'number') {
                const ackPitch = Math.round(event.pitch_shift);
                setAppliedRvcPitchShift(ackPitch);
              }
            } else if (event.type === 'effects') {
              setEffectsActive(Boolean(event.active));
            } else if (event.type === 'recording') {
              setRecording(true);
            } else if (event.type === 'recorded') {
              const rec = event as unknown as RealtimeRecordedEvent;
              setRecording(false);
              if (rec.raw_artifact_id && rec.processed_artifact_id) {
                mergeRecordingEntries([
                  {
                    id: `${rec.raw_artifact_id}:${rec.processed_artifact_id}`,
                    createdAt: new Date().toLocaleTimeString(),
                    rawArtifactId: rec.raw_artifact_id,
                    processedArtifactId: rec.processed_artifact_id,
                    durationMs: rec.duration_ms ?? 0,
                    compensationMs: compensationMsRef.current,
                  },
                ]);
              }
            } else if (event.type === 'error') {
              const errCode = String(event.code ?? event.error_code ?? '').toUpperCase();
              const errMsg = String(
                event.message ?? (engine === 'rvc' ? 'RVC 实时推理失败' : 'Seed-VC 实时推理失败'),
              );
              // Keep session alive for non-fatal command errors
              if (NON_FATAL_COMMAND_ERROR_CODES.has(errCode)) {
                setErrorMessage(`[${errCode}] ${errMsg}`);
                if (errCode === 'RECORD_FAILED') setRecording(false);
                if (errCode === 'EFFECTS_FAILED') setEffectsActive(false);
                return;
              }
              setStarting(false);
              setStartingStage('');
              setErrorMessage(errMsg);
              setStatusText('实时推理失败');
              setEnabled(false);
              setRecording(false);
              setEffectsActive(false);
              lastSentEffectsJsonRef.current = null;
              clearPitchRuntimeState();
              session.close();
              sessionRef.current = null;
              void cleanupAudio();
            }
          },
          onClose: () => {
            if (stoppingManuallyRef.current || cancelStartRef.current) return;
            if (sessionRef.current === session) {
              const wasRec = recordingRef.current;
              sessionRef.current = null;
              lastSentEffectsJsonRef.current = null;
              clearPitchRuntimeState();
              setEnabled(false);
              setStarting(false);
              setStartingStage('');
              setRecording(false);
              setEffectsActive(false);
              setStatusText('实时连接已断开');
              setLatencyMs(null);
              void cleanupAudio();
              // Look up already-persisted recording artifacts after unexpected disconnect
              window.setTimeout(() => {
                if (mountedRef.current) {
                  void recoverSavedRecordings();
                }
              }, wasRec ? 450 : 200);
            }
          },
        })
        .then((ready) => {
          if (cancelStartRef.current) {
            session.stop();
            session.close();
            sessionRef.current = null;
            void cleanupAudio();
            setStarting(false);
            setStartingStage('');
            return;
          }
          // Sync RVC runtime pitch capability & initial applied pitch from ready event
          if (engine === 'rvc') {
            const supported = typeof ready.pitch_supported === 'boolean' ? ready.pitch_supported : undefined;
            rvcPitchSupportedRef.current = supported;
            setRvcPitchSupported(supported);
            const initialActual =
              typeof ready.pitch_shift === 'number'
                ? Math.round(ready.pitch_shift)
                : Math.max(-24, Math.min(24, Math.round(params.rvcPitchShift)));
            setAppliedRvcPitchShift(initialActual);
            lastSentRvcPitchRef.current = initialActual;
            desiredRvcPitchRef.current = Math.max(-24, Math.min(24, Math.round(params.rvcPitchShift)));
          } else {
            clearPitchRuntimeState();
          }

          // Push initial FX chain ONCE and record serialized payload so the effects useEffect won't double-send
          const initialEffects = effectsRef.current;
          const serialized = JSON.stringify(initialEffects);
          if (session.sendCommand({ type: 'effects', effects: initialEffects })) {
            lastSentEffectsJsonRef.current = serialized;
          }
          const initialBypass = pttModeRef.current ? true : bypassedRef.current;
          setBypassed(initialBypass);
          bypassedRef.current = initialBypass;
          session.sendCommand({ type: 'bypass', enabled: initialBypass });

          setStarting(false);
          setStartingStage('');
          setEnabled(true);

          const modeLabel = ready.mode === 'experimental_fallback' ? '实验回退' : '实时';
          const precisionLabel = ready.fp16 === false ? 'FP32' : 'FP16';
          setStatusText(
            `${engine === 'rvc' ? 'RVC' : 'Seed-VC'} · ${modeLabel} · ${ready.model_id}${
              engine === 'rvc' ? '' : ` · ${precisionLabel}`
            }`,
          );
          setLatencyMs(params.blockTime + (engine === 'rvc' ? 0 : params.crossfade) + bufferMsRef.current);
        })
        .catch((error) => {
          setStarting(false);
          setStartingStage('');
          if (!cancelStartRef.current) {
            setErrorMessage(error instanceof Error ? error.message : '实时会话启动失败');
            setStatusText('启动失败');
          }
          session.close();
          sessionRef.current = null;
          void cleanupAudio();
        });
    } catch (error) {
      setStarting(false);
      setStartingStage('');
      if (!cancelStartRef.current) {
        setErrorMessage(error instanceof Error ? error.message : '无法启动麦克风或实时会话');
        setStatusText('启动失败');
      }
      void cleanupAudio();
    }
  }, [
    activeCapabilities,
    capabilities?.model_id,
    cleanupAudio,
    clearPitchRuntimeState,
    handleMicrophoneDisconnected,
    mergeRecordingEntries,
    monitor,
    params,
    recoverSavedRecordings,
    referenceArtifactId,
    refreshDevices,
    selectedInputId,
    selectedOutputId,
    selectedRealtimeModelId,
    starting,
    stopMicProbe,
  ]);

  const startRealtimeRef = useRef(startRealtime);
  startRealtimeRef.current = startRealtime;

  // Reliable restart trigger: only clears pendingRestartRef when timer actually fires (never dropped by state/prop updates)
  useEffect(() => {
    if (!pendingRestartRef.current || enabled || starting) return;
    if (restartTimerRef.current !== null) return;
    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null;
      if (!pendingRestartRef.current || !mountedRef.current) return;
      pendingRestartRef.current = false;
      void startRealtimeRef.current();
    }, 180);
  }, [enabled, starting]);

  const switchNextVoice = useCallback(() => {
    const engine = paramsRef.current.engine;
    const wasRunning = enabledRef.current || startingRef.current;

    if (engine === 'rvc') {
      const list = activeModelsRef.current;
      if (list.length <= 1) {
        setStatusText('当前仅有一个 RVC 音色模型');
        return;
      }
      const idx = list.findIndex((m) => m.id === selectedModelIdRef.current);
      const next = list[(idx + 1) % list.length];
      setSelectedRealtimeModelId(next.id);
      setStatusText(`已切换 RVC 音色：${next.name}`);
      if (wasRunning) {
        pendingRestartRef.current = true;
        stopRealtime(false, true);
      }
      return;
    }

    const refs = vaultRefsRef.current;
    if (refs.length <= 1) {
      setStatusText('当前仅有一段参考音色，无法切换');
      return;
    }
    const idx = refs.findIndex((r) => r.artifact_id === referenceArtifactIdRef.current);
    const next = refs[(idx + 1) % refs.length];
    setReferenceArtifactId(next.artifact_id);
    setReferenceName(next.display_name || next.filename);
    setStatusText(`已切换参考音色：${next.display_name || next.filename}`);
    if (wasRunning) {
      pendingRestartRef.current = true;
      stopRealtime(false, true);
    }
  }, [stopRealtime]);

  const connectHotkeys = useCallback(() => {
    const seq = ++hotkeyConnSeqRef.current;
    hotkeyClientRef.current?.close();
    const client = new RealtimeHotkeyClient();
    hotkeyClientRef.current = client;
    let hadError = false;
    const isStale = () => hotkeyConnSeqRef.current !== seq || hotkeyClientRef.current !== client;

    setHotkeyStatus('连接中…');
    client.connect(
      {
        ptt: pttKey.trim() || 'F8',
        next: nextKey.trim() || 'Ctrl+F9',
      },
      {
        onReady: () => {
          if (isStale()) return;
          setHotkeysConnected(true);
          setHotkeyStatus(`已监听 (${pttKey.trim() || 'F8'} / ${nextKey.trim() || 'Ctrl+F9'})`);
          pttPressedRef.current = false;
          if (pttModeRef.current) {
            setBypassEnabled(true);
          }
        },
        onPtt: (pressed) => {
          if (isStale()) return;
          pttPressedRef.current = pressed;
          if (pttModeRef.current) {
            setBypassEnabled(!pressed);
          }
        },
        onNext: () => {
          if (isStale()) return;
          switchNextVoice();
        },
        onError: (msg) => {
          if (isStale()) return;
          hadError = true;
          setHotkeysConnected(false);
          setHotkeyStatus(msg);
          setErrorMessage(msg);
          const wasHeld = pttPressedRef.current;
          pttPressedRef.current = false;
          if (pttModeRef.current || wasHeld) {
            setBypassEnabled(true);
          }
        },
        onClose: () => {
          if (isStale()) return;
          hotkeyClientRef.current = null;
          setHotkeysConnected(false);
          if (!hadError) {
            setHotkeyStatus('已断开');
          }
          const wasHeld = pttPressedRef.current;
          pttPressedRef.current = false;
          if (pttModeRef.current || wasHeld) {
            setBypassEnabled(true);
          }
        },
      },
    );
  }, [nextKey, pttKey, setBypassEnabled, switchNextVoice]);

  const reconnectAfterMicRecovery = useCallback(async () => {
    setErrorMessage('');
    await refreshDevices();
    try {
      if (selectedInputId && navigator.mediaDevices?.enumerateDevices) {
        const list = await navigator.mediaDevices.enumerateDevices();
        const stillExists = list.some((d) => d.kind === 'audioinput' && d.deviceId === selectedInputId);
        if (!stillExists) {
          setSelectedInputId('');
        }
      }
    } catch {
      // Ignore enumerate errors and fall back to default device
    }
    const shouldRestoreHotkeys = hotkeysWereConnectedBeforeMicDropRef.current;
    hotkeysWereConnectedBeforeMicDropRef.current = false;
    setMicDisconnected(false);
    setMicDeviceRecovered(false);
    pendingRestartRef.current = true;
    // Allow any updated selectedInputId state to commit before starting
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null;
      if (!pendingRestartRef.current || !mountedRef.current) return;
      pendingRestartRef.current = false;
      void startRealtimeRef.current();
      if (shouldRestoreHotkeys) {
        connectHotkeys();
      }
    }, 120);
  }, [connectHotkeys, refreshDevices, selectedInputId]);

  const startRecording = useCallback(async () => {
    if (!sessionRef.current || !enabledRef.current || recordingRef.current) return;
    setErrorMessage('');
    try {
      let projectId = recordingProjectIdRef.current;
      if (!projectId) {
        const created = await realtimeApi.createRealtimeProject(`双轨录制 ${new Date().toLocaleTimeString()}`);
        projectId = created.id;
        recordingProjectIdRef.current = projectId;
      }
      const clampedComp = Math.max(-2000, Math.min(2000, Math.round(compensationMsRef.current)));
      sessionRef.current.sendCommand({
        type: 'record',
        project_id: projectId,
        compensation_ms: clampedComp,
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '启动双轨录制失败');
    }
  }, []);

  const stopRecording = useCallback(() => {
    sessionRef.current?.sendCommand({ type: 'record_stop' });
  }, []);

  const runAutoTune = useCallback(async () => {
    setTuningBusy(true);
    setErrorMessage('');
    try {
      const res = await studioApi.tuneRealtime({
        block_ms: paramsRef.current.blockTime,
        latency_ms: latencyMs ?? paramsRef.current.blockTime + bufferMsRef.current,
        inference_ms: inferMs,
        dropped_blocks: droppedBlocks,
        buffer_ms: bufferMsRef.current,
        gpu_load: runtime.gpu?.utilization_pct ?? null,
      });
      setTuneRecommendation(res);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '获取实时调优推荐失败');
    } finally {
      setTuningBusy(false);
    }
  }, [droppedBlocks, inferMs, latencyMs, runtime.gpu?.utilization_pct]);

  const applyTuneRecommendation = useCallback(() => {
    if (!tuneRecommendation) return;
    const prevBlock = paramsRef.current.blockTime;
    const wasRunning = enabledRef.current || startingRef.current;
    userTouchedTimingRef.current = true;
    setPreviousTuning((prev) =>
      prev ?? { blockTime: prevBlock, bufferMs: bufferMsRef.current },
    );
    setParams((prev) => ({ ...prev, blockTime: tuneRecommendation.block_ms }));
    setBufferMs(tuneRecommendation.buffer_ms);
    if (wasRunning && tuneRecommendation.block_ms !== prevBlock) {
      pendingRestartRef.current = true;
      setStatusText(
        `正在重启以应用推荐参数：分块 ${tuneRecommendation.block_ms} ms / 缓冲 ${tuneRecommendation.buffer_ms} ms`,
      );
      stopRealtime(false, true);
    } else {
      setStatusText(
        `已应用自动调优推荐：分块 ${tuneRecommendation.block_ms} ms / 缓冲 ${tuneRecommendation.buffer_ms} ms`,
      );
    }
  }, [stopRealtime, tuneRecommendation]);

  const restorePreviousTuning = useCallback(() => {
    if (!previousTuning) return;
    const prevBlock = paramsRef.current.blockTime;
    const wasRunning = enabledRef.current || startingRef.current;
    userTouchedTimingRef.current = true;
    setParams((prev) => ({ ...prev, blockTime: previousTuning.blockTime }));
    setBufferMs(previousTuning.bufferMs);
    setPreviousTuning(null);
    if (wasRunning && previousTuning.blockTime !== prevBlock) {
      pendingRestartRef.current = true;
      setStatusText('正在重启并恢复自动调优前的手动分块与缓冲设置…');
      stopRealtime(false, true);
    } else {
      setStatusText('已恢复自动调优前的手动分块与缓冲设置');
    }
  }, [previousTuning, stopRealtime]);

  return {
    params,
    updateParams,
    enabled,
    starting,
    startingStage,
    startingElapsedSec,
    monitor,
    setMonitor,
    gateEnabled,
    setGateEnabled,
    gateThresholdDb,
    setGateThresholdDb,
    inputDb,
    gateOpen,
    probingMic,
    startMicProbe,
    stopMicProbe,
    inferMs,
    effectsMs,
    vstMs,
    vstLatencySamples,
    vstError,
    droppedBlocks,
    vu,
    latencyMs,
    statusText,
    errorMessage,
    referenceArtifactId,
    referenceName,
    uploadingReference,
    vaultRefs,
    selectReferenceById,
    handleReferenceUpload,
    inputDevices,
    outputDevices,
    selectedInputId,
    setSelectedInputId,
    selectedOutputId,
    setSelectedOutputId,
    capabilities,
    rvcCapabilities,
    activeModels,
    selectedRealtimeModelId,
    setSelectedRealtimeModelId,
    startRealtime,
    stopRealtime: () => stopRealtime(false, false),
    // Live RVC pitch shift
    rvcPitchSupported,
    appliedRvcPitchShift,
    // FX & VST3
    effects,
    effectsActive,
    allPresets,
    activePresetId,
    vstInfo,
    loadingVst,
    updateEffects,
    selectPreset,
    saveCustomPreset,
    deleteCustomPreset,
    refreshVstPlugins,
    // Dual-track Recording
    recording,
    compensationMs,
    setCompensationMs,
    recordings,
    startRecording,
    stopRecording,
    recoverSavedRecordings,
    // Hotkeys & Bypass
    bypassed,
    pttMode,
    pttKey,
    nextKey,
    hotkeysConnected,
    hotkeyStatus,
    setBypassEnabled,
    handlePttModeChange,
    setPttKey,
    setNextKey,
    connectHotkeys,
    disconnectHotkeys,
    switchNextVoice,
    micDisconnected,
    micDeviceRecovered,
    reconnectAfterMicRecovery,
    // Hardware & Auto-Tune
    gpu: runtime.gpu,
    bufferMs,
    setBufferMs,
    tuningBusy,
    tuneRecommendation,
    canRestorePrevious: previousTuning !== null,
    refreshHardware: () => void probeBackend(),
    runAutoTune,
    applyTuneRecommendation,
    restorePreviousTuning,
  };
}
