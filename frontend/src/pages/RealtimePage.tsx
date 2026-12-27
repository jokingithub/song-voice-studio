import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Headphones, Mic, Power, Radio, Square, UploadCloud } from 'lucide-react';
import { RotaryKnob } from '@/components/RotaryKnob';
import { VuMeter } from '@/components/VuMeter';
import { useModelStore } from '@/stores/modelStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { studioApi } from '@/api/client';
import { RealtimeSession, RvcRealtimeSession, SeedVcRealtimeSession } from '@/api/realtime';
import type { ModelItem, RealtimeCapabilities, ReferenceVaultItem, RvcRealtimeStartRequest } from '@/types/api';

type RealtimeAudioRuntime = {
  context: AudioContext;
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  inputNode: AudioNode;
  muteGain: GainNode;
  outputGain: GainNode;
};

const REALTIME_CAPTURE_WORKLET = `
class RealtimeCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(1024);
    this.offset = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;

    let sourceOffset = 0;
    while (sourceOffset < channel.length) {
      const count = Math.min(channel.length - sourceOffset, this.chunk.length - this.offset);
      this.chunk.set(channel.subarray(sourceOffset, sourceOffset + count), this.offset);
      this.offset += count;
      sourceOffset += count;
      if (this.offset === this.chunk.length) {
        const completed = this.chunk;
        this.chunk = new Float32Array(1024);
        this.offset = 0;
        this.port.postMessage(completed.buffer, [completed.buffer]);
      }
    }
    return true;
  }
}

registerProcessor('song-voice-realtime-capture', RealtimeCaptureProcessor);
`;

export const RealtimePage: React.FC = () => {
  const navigate = useNavigate();
  const { voices, addVoice } = useModelStore();
  const { runtimeMode } = useSettingsStore();

  const [realtimeEngine, setRealtimeEngine] = useState<'seedvc' | 'rvc'>('seedvc');
  const [enabled, setEnabled] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startingStage, setStartingStage] = useState('');
  const [startingElapsedSec, setStartingElapsedSec] = useState(0);
  const cancelStartRef = useRef(false);
  const [monitor, setMonitor] = useState(true);
  const [selectedVoice, setSelectedVoice] = useState(voices[0]?.artifact_id ?? voices[0]?.id ?? '');
  const [blockTime, setBlockTime] = useState(180);
  const [crossfade, setCrossfade] = useState(40);
  const [rvcContextMs, setRvcContextMs] = useState(800);
  const [diffusionSteps, setDiffusionSteps] = useState(6);
  const [maxRefSec, setMaxRefSec] = useState(3);
  const [rvcPitchShift, setRvcPitchShift] = useState(0);
  const [rvcIndexRate, setRvcIndexRate] = useState(0.75);
  const [rvcF0Method, setRvcF0Method] = useState<'rmvpe' | 'crepe' | 'harvest' | 'pm'>('rmvpe');
  const [gateEnabled, setGateEnabled] = useState(true);
  const [gateThresholdDb, setGateThresholdDb] = useState(-42);
  const [inputDb, setInputDb] = useState(-60);
  const [gateOpen, setGateOpen] = useState(false);
  const [probingMic, setProbingMic] = useState(false);
  const [inferMs, setInferMs] = useState(96);
  const [vu, setVu] = useState<[number, number]>([0.1, 0.1]);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [statusText, setStatusText] = useState('未启动');
  const [errorMessage, setErrorMessage] = useState('');
  const [referenceArtifactId, setReferenceArtifactId] = useState<string | null>(null);
  const [referenceName, setReferenceName] = useState('未上传实时参考音频');
  const [uploadingReference, setUploadingReference] = useState(false);
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedInputId, setSelectedInputId] = useState('');
  const [selectedOutputId, setSelectedOutputId] = useState('');
  const [capabilities, setCapabilities] = useState<RealtimeCapabilities | null>(null);
  const [realtimeModels, setRealtimeModels] = useState<ModelItem[]>([]);
  const [rvcCapabilities, setRvcCapabilities] = useState<RealtimeCapabilities | null>(null);
  const [rvcModels, setRvcModels] = useState<ModelItem[]>([]);
  const [selectedRealtimeModelId, setSelectedRealtimeModelId] = useState('');
  const [vaultRefs, setVaultRefs] = useState<ReferenceVaultItem[]>([]);
  const referenceInputRef = useRef<HTMLInputElement | null>(null);
  const knownReferenceIdsRef = useRef<Set<string>>(new Set());
  const sessionRef = useRef<RealtimeSession | null>(null);
  const audioRuntimeRef = useRef<RealtimeAudioRuntime | null>(null);
  const probeRef = useRef<{ stream: MediaStream; ctx: AudioContext; timer: number } | null>(null);
  const gateEnabledRef = useRef(gateEnabled);
  const gateThresholdDbRef = useRef(gateThresholdDb);

  const activeCapabilities = realtimeEngine === 'rvc' ? rvcCapabilities : capabilities;
  const activeModels = realtimeEngine === 'rvc' ? rvcModels : realtimeModels;

  const stopMicProbe = () => {
    const p = probeRef.current;
    probeRef.current = null;
    if (!p) return;
    window.clearInterval(p.timer);
    p.stream.getTracks().forEach((t) => t.stop());
    void p.ctx.close();
    setProbingMic(false);
    setInputDb(-60);
    setGateOpen(false);
  };

  const startMicProbe = async () => {
    if (enabled || probeRef.current) return;
    try {
      const constraints: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (selectedInputId) constraints.deviceId = { exact: selectedInputId };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
      const ctx = new AudioContext();
      await ctx.resume();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      const timer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
        const db = Math.max(-60, Math.min(0, 20 * Math.log10(Math.max(Math.sqrt(sumSq / buf.length), 1e-6))));
        setInputDb(db);
        setGateOpen(!gateEnabledRef.current || db >= gateThresholdDbRef.current);
      }, 45);
      probeRef.current = { stream, ctx, timer };
      setProbingMic(true);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '无法打开麦克风检测电平');
    }
  };

  useEffect(() => {
    gateEnabledRef.current = gateEnabled;
  }, [gateEnabled]);

  useEffect(() => {
    gateThresholdDbRef.current = gateThresholdDb;
  }, [gateThresholdDb]);

  useEffect(() => {
    let disposed = false;
    void Promise.allSettled([
      studioApi.getRealtimeCapabilities(),
      studioApi.getRvcRealtimeCapabilities(),
      studioApi.listModels('seedvc', 'ready'),
      studioApi.listModels('rvc'),
    ]).then(
      ([capabilityResult, rvcCapabilityResult, modelResult, rvcModelResult]) => {
        if (disposed) return;
        const caps = capabilityResult.status === 'fulfilled' ? capabilityResult.value : null;
        const models =
          modelResult.status === 'fulfilled' && modelResult.value
            ? modelResult.value.filter((model) => model.realtime_capable || model.id === 'seedvc-small-wavenet')
            : [];
        const rvcCaps = rvcCapabilityResult.status === 'fulfilled' ? rvcCapabilityResult.value : null;
        const rvcVoiceModels =
          rvcModelResult.status === 'fulfilled' && rvcModelResult.value
            ? rvcModelResult.value.filter((model) => model.id !== 'rvc-base-assets')
            : [];
        setCapabilities(caps);
        setRealtimeModels(models);
        setRvcCapabilities(rvcCaps);
        setRvcModels(rvcVoiceModels);
        if (caps?.default_block_ms) setBlockTime(caps.default_block_ms);
        if (caps?.default_crossfade_ms) setCrossfade(caps.default_crossfade_ms);
        const preferredModelId = caps?.model_id && models.some((model) => model.id === caps.model_id)
          ? caps.model_id
          : models[0]?.id ?? '';
        setSelectedRealtimeModelId(preferredModelId);
      },
    );

    void studioApi
      .listReferenceVault()
      .then((items) => {
        setVaultRefs(items);
        items.forEach((item) => knownReferenceIdsRef.current.add(item.artifact_id));
        if (items.length && !referenceArtifactId) {
          setReferenceArtifactId(items[0].artifact_id);
          setReferenceName(items[0].display_name || items[0].filename);
          setStatusText('已加载参考音色');
        }
      })
      .catch(() => setVaultRefs([]));

    return () => {
      disposed = true;
    };
  }, []);

  useEffect(() => {
    if (enabled) return;
    const preferredModelId = activeCapabilities?.model_id && activeModels.some((model) => model.id === activeCapabilities.model_id)
      ? activeCapabilities.model_id
      : activeModels[0]?.id ?? '';
    setSelectedRealtimeModelId(preferredModelId);
    if (activeCapabilities?.default_block_ms) setBlockTime(activeCapabilities.default_block_ms);
    if (activeCapabilities?.default_crossfade_ms) setCrossfade(activeCapabilities.default_crossfade_ms);
    if (realtimeEngine === 'rvc' && activeCapabilities?.default_context_ms) {
      setRvcContextMs(activeCapabilities.default_context_ms);
    }
  }, [activeCapabilities, activeModels, enabled]);

  useEffect(() => {
    let disposed = false;
    const refreshDevices = async () => {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (disposed) return;
        setInputDevices(devices.filter((device) => device.kind === 'audioinput'));
        setOutputDevices(devices.filter((device) => device.kind === 'audiooutput'));
      } catch {
        // Device enumeration can be unavailable before microphone permission is granted.
      }
    };
    void refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => {
      disposed = true;
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
    };
  }, []);

  useEffect(() => {
    if (audioRuntimeRef.current) {
      audioRuntimeRef.current.outputGain.gain.value = monitor ? 1 : 0;
    }
  }, [monitor]);

  const cleanupAudio = async () => {
    const runtime = audioRuntimeRef.current;
    audioRuntimeRef.current = null;
    if (!runtime) return;
    runtime.inputNode.disconnect();
    runtime.source.disconnect();
    runtime.muteGain.disconnect();
    runtime.outputGain.disconnect();
    runtime.stream.getTracks().forEach((track) => track.stop());
    await runtime.context.close();
  };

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

  const stopRealtime = () => {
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
  };

  const handleReferenceUpload = async (file?: File) => {
    if (!file) return;
    setUploadingReference(true);
    setErrorMessage('');
    try {
      const project = await studioApi.createProject('实时变声 · ' + file.name, 'realtime_conversion');
      const artifact = await studioApi.uploadReference(project.id, file);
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
      setSelectedVoice(voiceId);
      setReferenceArtifactId(artifact.id);
      knownReferenceIdsRef.current.add(artifact.id);
      setReferenceName(file.name);
      setStatusText('参考音频已就绪');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '参考音频上传失败');
    } finally {
      setUploadingReference(false);
    }
  };

  const startRealtime = async () => {
    if (sessionRef.current || starting) return;
    const artifactId = referenceArtifactId;
    if (realtimeEngine === 'seedvc' && !artifactId) {
      setErrorMessage('请先上传一个 Seed-VC 参考音频');
      return;
    }
    if (realtimeEngine === 'rvc' && !selectedRealtimeModelId) {
      setErrorMessage('请先选择一个 RVC 音色模型');
      return;
    }
    if (activeCapabilities && !activeCapabilities.available) {
      setErrorMessage(
        activeCapabilities.reason ||
          (realtimeEngine === 'rvc'
            ? '当前后端没有可用的 RVC 实时推理环境，请检查 RVC Python 环境、基础资源和 .pth 音色模型'
            : '当前后端没有可用的 Seed-VC 实时推理环境，请检查 GPU、Seed-VC 权重和专用 Python 环境'),
      );
      setStatusText('实时引擎未就绪');
      return;
    }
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
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
      });
      if (cancelStartRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        await context.close();
        setStarting(false);
        setStartingStage('');
        return;
      }
      if (navigator.mediaDevices.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        setInputDevices(devices.filter((device) => device.kind === 'audioinput'));
        setOutputDevices(devices.filter((device) => device.kind === 'audiooutput'));
      }
      const contextWithSink = context as AudioContext & {
        setSinkId?: (sinkId: string) => Promise<void>;
      };
      if (selectedOutputId && contextWithSink.setSinkId) {
        await contextWithSink.setSinkId(selectedOutputId);
      }
      // Keep the capture callback below one block so a busy main thread does
      // not add an extra quarter-second before the first frame is sent.
      const inputBufferSize = 1024;
      const muteGain = context.createGain();
      const outputGain = context.createGain();
      muteGain.gain.value = 0;
      outputGain.gain.value = monitor ? 1 : 0;
      const source = context.createMediaStreamSource(stream);
      const session: RealtimeSession = realtimeEngine === 'rvc'
        ? new RvcRealtimeSession()
        : new SeedVcRealtimeSession();
      const blockFrames = Math.round(context.sampleRate * blockTime / 1000);
      let pending = new Float32Array(blockFrames + inputBufferSize);
      let pendingLength = 0;
      let nextOutputTime = 0;
      let holdBlocks = 0;
      let lastMeterUpdate = 0;

      const processInput = (input: Float32Array) => {
        let rawSq = 0;
        let peak = 0;
        for (const sample of input) {
          rawSq += sample * sample;
          peak = Math.max(peak, Math.abs(sample));
        }
        const rawRms = Math.sqrt(rawSq / Math.max(1, input.length));
        const curDb = Math.max(-60, Math.min(0, 20 * Math.log10(Math.max(rawRms, 1e-6))));
        const now = performance.now();
        if (now - lastMeterUpdate >= 50) {
          lastMeterUpdate = now;
          setInputDb(curDb);
          setVu([Math.min(1, peak * 1.8), Math.min(1, peak * 1.6)]);
        }

        if (pendingLength + input.length > pending.length) {
          const expanded = new Float32Array(Math.max(pending.length * 2, pendingLength + input.length));
          expanded.set(pending.subarray(0, pendingLength));
          pending = expanded;
        }
        pending.set(input, pendingLength);
        pendingLength += input.length;
        let offset = 0;
        while (pendingLength - offset >= blockFrames) {
          const block = pending.subarray(offset, offset + blockFrames);
          offset += blockFrames;

          let bSq = 0;
          for (let i = 0; i < block.length; i++) bSq += block[i] * block[i];
          const bDb = Math.max(-60, Math.min(0, 20 * Math.log10(Math.max(Math.sqrt(bSq / Math.max(1, block.length)), 1e-6))));

          if (!gateEnabledRef.current || bDb >= gateThresholdDbRef.current) {
            holdBlocks = Math.max(1, Math.round(260 / blockTime));
            setGateOpen(true);
            session.sendAudio(block);
          } else if (holdBlocks > 0) {
            holdBlocks -= 1;
            setGateOpen(true);
            if (holdBlocks === 0) {
              const fadeN = Math.min(block.length, Math.round(context.sampleRate * 0.04));
              for (let i = 0; i < fadeN; i++) block[block.length - fadeN + i] *= 1 - i / fadeN;
            }
            session.sendAudio(block);
          } else {
            setGateOpen(false);
            nextOutputTime = 0;
          }
        }
        if (offset > 0) {
          pending.copyWithin(0, offset, pendingLength);
          pendingLength -= offset;
        }
      };

      let inputNode: AudioNode;
      if (context.audioWorklet) {
        const workletUrl = URL.createObjectURL(
          new Blob([REALTIME_CAPTURE_WORKLET], { type: 'application/javascript' }),
        );
        try {
          await context.audioWorklet.addModule(workletUrl);
          const workletNode = new AudioWorkletNode(context, 'song-voice-realtime-capture', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer | Float32Array>) => {
            const payload = event.data;
            if (payload instanceof ArrayBuffer) {
              processInput(new Float32Array(payload));
            } else if (payload instanceof Float32Array) {
              processInput(payload);
            }
          };
          inputNode = workletNode;
        } catch {
          const scriptNode = context.createScriptProcessor(inputBufferSize, 1, 1);
          scriptNode.onaudioprocess = (event) => {
            processInput(event.inputBuffer.getChannelData(0));
          };
          inputNode = scriptNode;
        } finally {
          URL.revokeObjectURL(workletUrl);
        }
      } else {
        const scriptNode = context.createScriptProcessor(inputBufferSize, 1, 1);
        scriptNode.onaudioprocess = (event) => {
          processInput(event.inputBuffer.getChannelData(0));
        };
        inputNode = scriptNode;
      }

      const sessionRequest = realtimeEngine === 'rvc'
        ? {
            type: 'start' as const,
            voice_model_id: selectedRealtimeModelId,
            sample_rate: context.sampleRate,
            channels: 1 as const,
            block_ms: blockTime,
            crossfade_ms: 0,
            context_ms: rvcContextMs,
            right_context_ms: 40,
            f0_method: rvcF0Method,
            pitch_shift: rvcPitchShift,
            index_rate: rvcIndexRate,
            protect: 0.33,
          } satisfies RvcRealtimeStartRequest
        : {
            type: 'start' as const,
            reference_artifact_id: artifactId as string,
            voice_model_id: selectedRealtimeModelId || capabilities?.model_id || undefined,
            sample_rate: context.sampleRate,
            channels: 1 as const,
            block_ms: blockTime,
            crossfade_ms: crossfade,
            diffusion_steps: diffusionSteps,
            max_prompt_length: maxRefSec,
            fp16: true,
            adaptive_diffusion: true,
          };

      setStartingStage(
        realtimeEngine === 'rvc'
          ? '正在将 HuBERT / RMVPE 与 RVC 音色模型加载到显存并预热（首次约 15–25 秒）…'
          : '正在加载 Seed-VC 实时权重并预热首帧推理缓存（首次约 8–15 秒）…',
      );

      session.connect(
        sessionRequest,
        {
          onAudio: (audio) => {
            if (context.state === 'closed' || audio.length === 0) return;
            const buffer = context.createBuffer(1, audio.length, context.sampleRate);
            buffer.getChannelData(0).set(audio);
            const bufferSource = context.createBufferSource();
            bufferSource.buffer = buffer;
            bufferSource.connect(outputGain);
            const now = context.currentTime;
            if (nextOutputTime < now || nextOutputTime > now + 0.6) {
              nextOutputTime = now + 0.02;
            }
            bufferSource.start(nextOutputTime);
            nextOutputTime += buffer.duration;
          },
          onEvent: (event) => {
            if (event.type === 'metrics') {
              const metrics = event as { inference_ms?: number };
              const inference = metrics.inference_ms ?? 0;
              setInferMs(inference);
              setLatencyMs(Math.round(blockTime + (realtimeEngine === 'rvc' ? 0 : crossfade) + inference));
            } else if (event.type === 'error') {
              setStarting(false);
              setStartingStage('');
              setErrorMessage(String(event.message ?? (realtimeEngine === 'rvc' ? 'RVC 实时推理失败' : 'Seed-VC 实时推理失败')));
              setStatusText('实时推理失败');
              setEnabled(false);
              session.close();
              sessionRef.current = null;
              void cleanupAudio();
            }
          },
        },
      ).then((ready) => {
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
        setStatusText((realtimeEngine === 'rvc' ? 'RVC' : 'Seed-VC') + ' · ' + modeLabel + ' · ' + ready.model_id + (realtimeEngine === 'rvc' ? '' : ' · ' + precisionLabel));
        setLatencyMs(blockTime + (realtimeEngine === 'rvc' ? 0 : crossfade));
      }).catch((error) => {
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

      source.connect(inputNode);
      inputNode.connect(muteGain);
      muteGain.connect(context.destination);
      outputGain.connect(context.destination);
      audioRuntimeRef.current = { context, stream, source, inputNode, muteGain, outputGain };
      sessionRef.current = session;
    } catch (error) {
      setStarting(false);
      setStartingStage('');
      if (!cancelStartRef.current) {
        setErrorMessage(error instanceof Error ? error.message : '无法启动麦克风或实时会话');
        setStatusText('启动失败');
      }
      void cleanupAudio();
    }
  };

  useEffect(() => () => { stopMicProbe(); stopRealtime(); }, []);

  const overloaded = enabled && inferMs > blockTime;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Clean 40px Studio Sub-Toolbar */}
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>实时变声</span>
          <span className="slash-sep">/</span>
          <span className="mono" style={{ fontSize: 11, color: enabled ? 'var(--accent-emerald)' : starting ? 'var(--accent-amber)' : 'var(--text-muted)' }}>
            {starting ? (
              <span className="spin-ring" style={{ width: 10, height: 10, verticalAlign: -1, marginRight: 6, color: 'var(--accent-amber)' }} />
            ) : (
              <Radio size={12} style={{ verticalAlign: -2, marginRight: 5 }} />
            )}
            {starting ? `正在加载实时模型 (${startingElapsedSec}s)…` : statusText}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="seg">
            <button
              type="button"
              className={`seg-item ${realtimeEngine === 'seedvc' ? 'active' : ''}`}
              disabled={enabled || starting}
              onClick={() => setRealtimeEngine('seedvc')}
            >
              Seed-VC 实时
            </button>
            <button
              type="button"
              className={`seg-item ${realtimeEngine === 'rvc' ? 'active' : ''}`}
              disabled={enabled || starting}
              onClick={() => setRealtimeEngine('rvc')}
            >
              RVC 实时
            </button>
          </div>
          {starting ? (
            <>
              <button
                type="button"
                className="btn"
                disabled
                style={{
                  height: 28,
                  padding: '0 12px',
                  borderColor: 'rgba(217,155,67,0.45)',
                  color: 'var(--accent-amber)',
                }}
              >
                <span className="spin-ring" style={{ width: 11, height: 11, color: 'var(--accent-amber)' }} />
                模型加载中 ({startingElapsedSec}s)
              </button>
              <button
                type="button"
                className="btn btn-danger-soft"
                onClick={stopRealtime}
                style={{ height: 28, padding: '0 10px' }}
              >
                <Square size={11} /> 取消
              </button>
            </>
          ) : (
            <button
              type="button"
              className={enabled ? 'btn btn-danger' : 'btn btn-primary'}
              onClick={enabled ? stopRealtime : startRealtime}
              style={{ height: 28, padding: '0 14px' }}
            >
              <Power size={13} />
              {enabled ? '停止实时变声' : '启动实时变声'}
            </button>
          )}
        </div>
      </div>

      <div className="scroll-page">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 1240, margin: '0 auto' }}>

      {starting && (
        <div
          className="studio-panel"
          style={{
            padding: '13px 16px',
            borderColor: 'rgba(217,155,67,0.52)',
            background: 'rgba(217,155,67,0.07)',
            display: 'flex',
            flexDirection: 'column',
            gap: 9,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <span className="spin-ring" style={{ width: 14, height: 14, color: 'var(--accent-amber)' }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                  正在启动 {realtimeEngine === 'rvc' ? 'RVC' : 'Seed-VC'} 实时变声…
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                  {startingStage || '正在加载模型并预热推理引擎，请稍候…'}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
              <span className="mono" style={{ fontSize: 12, color: 'var(--accent-amber)', fontWeight: 600 }}>
                已耗时 {startingElapsedSec} 秒
              </span>
              <button
                type="button"
                className="btn btn-danger-soft"
                style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                onClick={stopRealtime}
              >
                <Square size={10} /> 取消启动
              </button>
            </div>
          </div>
          <div className="indeterminate-track">
            <div className="indeterminate-bar" />
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          className="studio-panel"
          style={{ padding: '12px 16px', borderColor: 'rgba(251,113,133,0.55)', color: '#fecdd3' }}
        >
          {errorMessage}
        </div>
      )}

      {runtimeMode === 'cloud' && (
        <div
          className="studio-panel"
          style={{
            padding: '12px 16px',
            borderColor: 'rgba(56,189,248,0.35)',
            fontSize: 13,
            color: '#bae6fd',
          }}
        >
          提示：当前处于云端模式，低延迟实时麦克风变声推荐在桌面端本地 GPU 运行以获得 &lt; 220ms 端到端体验。
        </div>
      )}

      {overloaded && (
        <div
          className="studio-panel"
          style={{
            padding: '12px 16px',
            borderColor: 'rgba(251,113,133,0.55)',
            background: 'rgba(251,113,133,0.1)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            color: '#fecdd3',
            fontSize: 13,
          }}
        >
          <AlertTriangle size={17} />
          单块推理耗时 ({inferMs} ms) 已超出分块时长 ({blockTime} ms)，请降低推理负载或增大分块时长避免爆音。
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(0, 1fr)', gap: 18 }}>
        <div className="studio-panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 }}>
            <div className="studio-well" style={{ padding: 12, minWidth: 0 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>音频输入设备（麦克风）</div>
              <select
                className="field-select"
                value={selectedInputId}
                onChange={(event) => setSelectedInputId(event.target.value)}
              >
                <option value="">默认输入设备</option>
                {inputDevices.map((device, index) => (
                  <option key={device.deviceId || 'input-' + index} value={device.deviceId}>
                    {device.label || '输入设备 ' + (index + 1)}
                  </option>
                ))}
              </select>
            </div>
            <div className="studio-well" style={{ padding: 12, minWidth: 0 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>音频输出设备（虚拟麦克风）</div>
              <select
                className="field-select"
                value={selectedOutputId}
                onChange={(event) => setSelectedOutputId(event.target.value)}
              >
                <option value="">默认输出设备</option>
                {outputDevices.map((device, index) => (
                  <option key={device.deviceId || 'output-' + index} value={device.deviceId}>
                    {device.label || '输出设备 ' + (index + 1)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="studio-well" style={{ padding: 12, minWidth: 0 }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>
              {realtimeEngine === 'rvc' ? 'RVC 音色模型' : 'Seed-VC 实时模型'}
            </div>
            <select
              className="field-select"
              value={selectedRealtimeModelId}
              onChange={(event) => setSelectedRealtimeModelId(event.target.value)}
              disabled={enabled || starting || activeModels.length === 0}
              style={{ opacity: enabled || starting || activeModels.length === 0 ? 0.65 : 1 }}
            >
              {activeModels.length === 0 ? (
                <option value="">{realtimeEngine === 'rvc' ? '暂无可用 RVC 音色模型' : '暂无可用实时模型'}</option>
              ) : (
                activeModels.map((model) => {
                  const modeLabel = model.realtime_mode === 'experimental_fallback' ? '实验回退' : '实时';
                  const rateLabel = model.sample_rate ? ' · ' + model.sample_rate / 1000 + ' kHz' : '';
                  return (
                    <option key={model.id} value={model.id}>
                      {model.name}{realtimeEngine === 'seedvc' ? ' · ' + modeLabel + rateLabel : ''}
                    </option>
                  );
                })
              )}
            </select>
            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 6 }}>
              {realtimeEngine === 'rvc' ? '实时转换直接使用所选 .pth 音色模型，无需参考音频' : '会话启动时会把这里选择的模型 ID 发送给后端'}
            </div>
            {realtimeEngine === 'rvc' && rvcCapabilities && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                <span className="mono" style={{ fontSize: 10.5, color: rvcCapabilities.available ? '#34d399' : '#fbbf24' }}>
                  {rvcCapabilities.available ? '● RVC 实时引擎已就绪' : rvcCapabilities.reason || 'RVC 实时引擎未就绪'}
                </span>
                {!rvcCapabilities.available && (
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                    onClick={() => navigate('/models?category=rvc')}
                  >
                    前往模型管理配置 <ArrowRight size={11} />
                  </button>
                )}
              </div>
            )}
          </div>

          {realtimeEngine === 'seedvc' && <div className="studio-well" style={{ padding: 12, minWidth: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>目标参考音色（支持直接复用历史音色库）</span>
              {capabilities && (
                <span className="mono" style={{ fontSize: 10.5, color: capabilities.available ? '#34d399' : '#fbbf24' }}>
                  {capabilities.available ? `后端就绪 · ${capabilities.model_id ?? capabilities.mode}` : '实时引擎未就绪'}
                </span>
              )}
            </div>
            <select
              className="field-select"
              value={referenceArtifactId ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                const vaultMatch = vaultRefs.find((item) => item.artifact_id === val);
                if (vaultMatch) {
                  setReferenceArtifactId(vaultMatch.artifact_id);
                  setReferenceName(vaultMatch.display_name || vaultMatch.filename);
                  setStatusText('已选择参考音色');
                } else {
                  setReferenceArtifactId(null);
                  setReferenceName('未上传实时参考音频');
                }
              }}
            >
              {vaultRefs.length === 0 ? (
                <option value="">暂无可用参考音色，请先上传一段干声</option>
              ) : (
                vaultRefs.map((item) => {
                  const durLabel = item.duration_ms ? `（${(item.duration_ms / 1000).toFixed(1)} 秒）` : '';
                  const star = item.pinned ? '★ ' : '';
                  return (
                    <option key={item.artifact_id} value={item.artifact_id}>
                      {star}{item.display_name || item.filename}{durLabel}
                    </option>
                  );
                })
              )}
            </select>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
              <button className="btn" onClick={() => referenceInputRef.current?.click()} disabled={uploadingReference}>
                <UploadCloud size={14} /> {uploadingReference ? '上传中…' : '上传实时参考音频'}
              </button>
              <span
                className="mono"
                style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}
                title={referenceName}
              >
                {referenceName}
              </span>
              <input
                ref={referenceInputRef}
                type="file"
                accept="audio/*"
                style={{ display: 'none' }}
                onChange={(event) => {
                  void handleReferenceUpload(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </div>
          </div>}

          <div className="studio-well" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10, opacity: gateEnabled ? 1 : 0.6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>输入阈值过滤（噪声门）</span>
                <span className="mono" style={{ fontSize: 11, color: !(enabled || probingMic) ? 'var(--text-muted)' : gateOpen || !gateEnabled ? '#34d399' : 'var(--text-muted)' }}>
                  {!gateEnabled ? '直通' : !(enabled || probingMic) ? '未检测' : gateOpen ? '● 语音通过' : '○ 静音已过滤'}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {!enabled && (
                  <button className="btn" style={{ height: 24, fontSize: 11, padding: '0 8px' }} onClick={() => (probingMic ? stopMicProbe() : void startMicProbe())}>
                    {probingMic ? '停止检测' : '检测电平'}
                  </button>
                )}
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={gateEnabled} onChange={(e) => setGateEnabled(e.target.checked)} />
                  启用过滤
                </label>
              </div>
            </div>
            <div style={{ position: 'relative', height: 9, borderRadius: 4, background: '#0b0d12', border: '1px solid var(--border-subtle)', overflow: 'hidden' }}>
              <div
                style={{
                  height: '100%',
                  width: `${enabled || probingMic ? Math.max(0, Math.min(100, ((inputDb + 60) / 60) * 100)) : 0}%`,
                  background: gateOpen || !gateEnabled ? 'linear-gradient(90deg, #34d399, #f5a623)' : '#4b5563',
                  transition: 'width 0.05s linear',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${((gateThresholdDb + 60) / 60) * 100}%`,
                  width: 2,
                  background: '#ededf0',
                }}
              />
            </div>
            <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-muted)' }}>
              <span>-60 dB</span>
              <span>
                输入 {enabled || probingMic ? `${inputDb.toFixed(1)} dB` : '-- dB'} · 门限 {gateThresholdDb} dB
              </span>
              <span>-10 dB</span>
            </div>
            <input
              type="range"
              min={-60}
              max={-10}
              step={1}
              disabled={!gateEnabled}
              value={gateThresholdDb}
              onChange={(e) => setGateThresholdDb(Number(e.target.value))}
              style={{ width: '100%' }}
            />
          </div>

          <div className="studio-well" style={{ padding: 18, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
            <RotaryKnob
              label="分块时长"
              value={blockTime}
              min={80}
              max={400}
              step={20}
              defaultValue={180}
              unit=" ms"
              accent="amber"
              onChange={setBlockTime}
            />
            <RotaryKnob
              label={realtimeEngine === 'rvc' ? '上下文窗口' : '交叉淡化'}
              value={realtimeEngine === 'rvc' ? rvcContextMs : crossfade}
              min={realtimeEngine === 'rvc' ? 400 : 20}
              max={realtimeEngine === 'rvc' ? 1200 : 120}
              step={realtimeEngine === 'rvc' ? 100 : 10}
              defaultValue={realtimeEngine === 'rvc' ? 800 : 40}
              unit=" ms"
              accent="cyan"
              onChange={realtimeEngine === 'rvc' ? setRvcContextMs : setCrossfade}
            />
            <RotaryKnob
              label={realtimeEngine === 'rvc' ? '音高偏移' : '扩散步数'}
              value={realtimeEngine === 'rvc' ? rvcPitchShift : diffusionSteps}
              min={realtimeEngine === 'rvc' ? -12 : 4}
              max={realtimeEngine === 'rvc' ? 12 : 40}
              step={realtimeEngine === 'rvc' ? 1 : 2}
              defaultValue={realtimeEngine === 'rvc' ? 0 : 6}
              unit={realtimeEngine === 'rvc' ? ' 半音' : ' 步'}
              accent="violet"
              onChange={realtimeEngine === 'rvc' ? setRvcPitchShift : setDiffusionSteps}
            />
            <RotaryKnob
              label={realtimeEngine === 'rvc' ? '索引比例' : '最大参考时长'}
              value={realtimeEngine === 'rvc' ? rvcIndexRate : maxRefSec}
              min={realtimeEngine === 'rvc' ? 0 : 1}
              max={realtimeEngine === 'rvc' ? 1 : 15}
              step={realtimeEngine === 'rvc' ? 0.05 : 1}
              defaultValue={realtimeEngine === 'rvc' ? 0.75 : 3}
              unit={realtimeEngine === 'rvc' ? '' : ' 秒'}
              formatValue={realtimeEngine === 'rvc' ? (value) => value.toFixed(2) : undefined}
              accent="cyan"
              onChange={realtimeEngine === 'rvc' ? setRvcIndexRate : setMaxRefSec}
            />
          </div>
          {realtimeEngine === 'rvc' && (
            <div className="studio-well" style={{ padding: 12, minWidth: 0 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>RVC 音高提取算法</div>
              <select
                className="field-select"
                value={rvcF0Method}
                disabled={enabled || starting}
                onChange={(event) => setRvcF0Method(event.target.value as 'rmvpe' | 'crepe' | 'harvest' | 'pm')}
              >
                <option value="rmvpe">RMVPE（推荐）</option>
                <option value="crepe">CREPE</option>
                <option value="harvest">Harvest</option>
                <option value="pm">Parselmouth</option>
              </select>
            </div>
          )}
        </div>

        <div className="studio-panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
              <Mic size={16} color="#f5a623" /> 实时遥测仪表
            </span>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <Headphones size={14} />
              <input type="checkbox" checked={monitor} onChange={(e) => setMonitor(e.target.checked)} />
              耳机耳返监听
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="studio-well" style={{ padding: 14 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>端到端实时延迟</div>
              <div className="mono" style={{ fontSize: 24, fontWeight: 700, color: starting ? 'var(--accent-amber)' : '#38bdf8', marginTop: 4 }}>
                {starting ? `${startingElapsedSec}s` : enabled && latencyMs !== null ? latencyMs + ' ms' : '-- ms'}
              </div>
              {starting && (
                <div style={{ fontSize: 10.5, color: 'var(--accent-amber)', marginTop: 2 }}>正在加载模型…</div>
              )}
            </div>
            <div className="studio-well" style={{ padding: 14 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>单块推理耗时</div>
              <div
                className="mono"
                style={{
                  fontSize: 24,
                  fontWeight: 700,
                  color: starting ? 'var(--accent-amber)' : overloaded ? '#fb7185' : '#34d399',
                  marginTop: 4,
                }}
              >
                {starting ? '预热中' : enabled ? `${inferMs} ms` : '-- ms'}
              </div>
            </div>
          </div>

          <VuMeter leftLevel={vu[0]} rightLevel={vu[1]} />

          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            会话状态 · {statusText}
          </div>

          <div className="studio-well" style={{ padding: 14, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            <div style={{ color: 'var(--text-primary)', fontWeight: 600, marginBottom: 4 }}>
              虚拟麦克风输出说明
            </div>
            1. 在输出设备中选择 <code>CABLE Input (VB-Audio)</code>。<br />
            2. 在 OBS / Discord / 腾讯会议中将麦克风设为 <code>CABLE Output</code>。<br />
            3. 保持单块推理耗时低于 Block Time 的 80% 可获得零卡顿直播体验。
          </div>
        </div>
      </div>
      </div>
      </div>
    </div>
  );
};
