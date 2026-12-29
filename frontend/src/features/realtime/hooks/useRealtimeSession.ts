import { useCallback, useEffect, useRef, useState } from 'react';
import { useAudioDevices } from '@/hooks/useAudioDevices';
import { useReferenceVault } from '@/hooks/useReferenceVault';
import { useModelStore } from '@/stores/modelStore';
import type { ModelItem, RealtimeCapabilities, RvcRealtimeStartRequest } from '@/types/api';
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
import type { RealtimeAudioRuntime, RealtimeEngine, RealtimeParamsState } from '../types';
import { useMicProbe } from './useMicProbe';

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

export function useRealtimeSession() {
  const { addVoice } = useModelStore();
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

  const cancelStartRef = useRef(false);
  const stoppingManuallyRef = useRef(false);
  const sessionRef = useRef<RealtimeSession | null>(null);
  const audioRuntimeRef = useRef<RealtimeAudioRuntime | null>(null);
  const gateEnabledRef = useRef(gateEnabled);
  const gateThresholdDbRef = useRef(gateThresholdDb);

  gateEnabledRef.current = gateEnabled;
  gateThresholdDbRef.current = gateThresholdDb;

  const activeCapabilities = params.engine === 'rvc' ? rvcCapabilities : capabilities;
  const activeModels = params.engine === 'rvc' ? rvcModels : realtimeModels;

  const updateParams = useCallback((patch: Partial<RealtimeParamsState>) => {
    setParams((prev) => ({ ...prev, ...patch }));
  }, []);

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

  // Load capabilities and engine models once
  useEffect(() => {
    let disposed = false;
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

      setParams((prev) => ({
        ...prev,
        blockTime: caps?.default_block_ms ?? prev.blockTime,
        crossfade: caps?.default_crossfade_ms ?? prev.crossfade,
      }));
      const preferredModelId =
        caps?.model_id && models.some((m) => m.id === caps.model_id)
          ? caps.model_id
          : models[0]?.id ?? '';
      setSelectedRealtimeModelId(preferredModelId);
    });

    return () => {
      disposed = true;
    };
  }, []);

  // Auto-select first vault reference once loaded
  useEffect(() => {
    if (vaultRefs.length > 0 && !referenceArtifactId) {
      setReferenceArtifactId(vaultRefs[0].artifact_id);
      setReferenceName(vaultRefs[0].display_name || vaultRefs[0].filename);
      setStatusText((cur) => (cur === '未启动' ? '已加载参考音色' : cur));
    }
  }, [vaultRefs, referenceArtifactId]);

  // Sync preferred model and defaults when switching engine while idle
  useEffect(() => {
    if (enabled) return;
    const preferredModelId =
      activeCapabilities?.model_id && activeModels.some((m) => m.id === activeCapabilities.model_id)
        ? activeCapabilities.model_id
        : activeModels[0]?.id ?? '';
    setSelectedRealtimeModelId(preferredModelId);
    setParams((prev) => ({
      ...prev,
      blockTime: activeCapabilities?.default_block_ms ?? prev.blockTime,
      crossfade: activeCapabilities?.default_crossfade_ms ?? prev.crossfade,
      rvcContextMs:
        params.engine === 'rvc' && activeCapabilities?.default_context_ms
          ? activeCapabilities.default_context_ms
          : prev.rvcContextMs,
    }));
  }, [activeCapabilities, activeModels, enabled, params.engine]);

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
    const runtime = audioRuntimeRef.current;
    audioRuntimeRef.current = null;
    await disposeRealtimeAudioRuntime(runtime);
  }, []);

  const stopRealtime = useCallback(() => {
    stoppingManuallyRef.current = true;
    cancelStartRef.current = true;
    sessionRef.current?.stop();
    sessionRef.current?.close();
    sessionRef.current = null;
    void cleanupAudio();
    setStarting(false);
    setStartingStage('');
    setEnabled(false);
    setStatusText('已停止');
    setLatencyMs(null);
    setVu([0.05, 0.05]);
  }, [cleanupAudio]);

  // Ensure teardown when leaving the page
  useEffect(() => {
    return () => {
      stopMicProbe();
      stopRealtime();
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
    setErrorMessage('');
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
        stream.getTracks().forEach((track) => track.stop());
        await context.close();
        setStarting(false);
        setStartingStage('');
        return;
      }

      await refreshDevices();
      await applyOutputSinkId(context, selectedOutputId);

      const muteGain = context.createGain();
      const outputGain = context.createGain();
      muteGain.gain.value = 0;
      outputGain.gain.value = monitor ? 1 : 0;

      const source = context.createMediaStreamSource(stream);
      const session: RealtimeSession =
        engine === 'rvc' ? new RvcRealtimeSession() : new SeedVcRealtimeSession();

      const outputScheduler = createOutputAudioScheduler(context, outputGain);

      const processInput = createInputBlockProcessor({
        sampleRate: context.sampleRate,
        blockTimeMs: params.blockTime,
        getGateEnabled: () => gateEnabledRef.current,
        getGateThresholdDb: () => gateThresholdDbRef.current,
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
              pitch_shift: params.rvcPitchShift,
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
          onEvent: (event) => {
            if (event.type === 'metrics') {
              const metrics = event as { inference_ms?: number };
              const inference = metrics.inference_ms ?? 0;
              setInferMs(inference);
              setLatencyMs(
                Math.round(params.blockTime + (engine === 'rvc' ? 0 : params.crossfade) + inference),
              );
            } else if (event.type === 'error') {
              setStarting(false);
              setStartingStage('');
              setErrorMessage(
                String(event.message ?? (engine === 'rvc' ? 'RVC 实时推理失败' : 'Seed-VC 实时推理失败')),
              );
              setStatusText('实时推理失败');
              setEnabled(false);
              session.close();
              sessionRef.current = null;
              void cleanupAudio();
            }
          },
          onClose: () => {
            if (stoppingManuallyRef.current || cancelStartRef.current) return;
            if (sessionRef.current === session) {
              sessionRef.current = null;
              setEnabled(false);
              setStarting(false);
              setStartingStage('');
              setStatusText('实时连接已断开');
              setLatencyMs(null);
              void cleanupAudio();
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
          setLatencyMs(params.blockTime + (engine === 'rvc' ? 0 : params.crossfade));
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
    monitor,
    params,
    referenceArtifactId,
    refreshDevices,
    selectedInputId,
    selectedOutputId,
    selectedRealtimeModelId,
    starting,
    stopMicProbe,
  ]);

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
    stopRealtime,
  };
}
