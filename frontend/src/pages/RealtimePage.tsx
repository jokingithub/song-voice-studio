import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Headphones, Mic, Power, Radio, UploadCloud } from 'lucide-react';
import { RotaryKnob } from '@/components/RotaryKnob';
import { VuMeter } from '@/components/VuMeter';
import { useModelStore } from '@/stores/modelStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { studioApi } from '@/api/client';
import { SeedVcRealtimeSession } from '@/api/realtime';
import type { ModelItem, RealtimeCapabilities, ReferenceVaultItem } from '@/types/api';

type RealtimeAudioRuntime = {
  context: AudioContext;
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  inputNode: ScriptProcessorNode;
  muteGain: GainNode;
  outputGain: GainNode;
};

export const RealtimePage: React.FC = () => {
  const { voices, addVoice } = useModelStore();
  const { runtimeMode } = useSettingsStore();

  const [enabled, setEnabled] = useState(false);
  const [monitor, setMonitor] = useState(true);
  const [selectedVoice, setSelectedVoice] = useState(voices[0]?.artifact_id ?? voices[0]?.id ?? '');
  const [blockTime, setBlockTime] = useState(180);
  const [crossfade, setCrossfade] = useState(40);
  const [diffusionSteps, setDiffusionSteps] = useState(8);
  const [maxRefSec, setMaxRefSec] = useState(10);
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
  const [selectedRealtimeModelId, setSelectedRealtimeModelId] = useState('');
  const [vaultRefs, setVaultRefs] = useState<ReferenceVaultItem[]>([]);
  const referenceInputRef = useRef<HTMLInputElement | null>(null);
  const knownReferenceIdsRef = useRef<Set<string>>(new Set());
  const sessionRef = useRef<SeedVcRealtimeSession | null>(null);
  const audioRuntimeRef = useRef<RealtimeAudioRuntime | null>(null);
  const probeRef = useRef<{ stream: MediaStream; ctx: AudioContext; timer: number } | null>(null);
  const gateEnabledRef = useRef(gateEnabled);
  const gateThresholdDbRef = useRef(gateThresholdDb);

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
    void Promise.allSettled([studioApi.getRealtimeCapabilities(), studioApi.listModels('seedvc', 'ready')]).then(
      ([capabilityResult, modelResult]) => {
        if (disposed) return;
        const caps = capabilityResult.status === 'fulfilled' ? capabilityResult.value : null;
        const models =
          modelResult.status === 'fulfilled' && modelResult.value
            ? modelResult.value.filter((model) => model.realtime_capable || model.id === 'seedvc-small-wavenet')
            : [];
        setCapabilities(caps);
        setRealtimeModels(models);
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
          setReferenceName(items[0].filename);
          setStatusText('已加载历史参考音色');
        }
      })
      .catch(() => setVaultRefs([]));

    return () => {
      disposed = true;
    };
  }, []);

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

  const stopRealtime = () => {
    sessionRef.current?.stop();
    sessionRef.current?.close();
    sessionRef.current = null;
    void cleanupAudio();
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
    if (sessionRef.current) return;
    const artifactId = referenceArtifactId;
    if (!artifactId) {
      setErrorMessage('请先上传一个 Seed-VC 参考音频');
      return;
    }
    if (capabilities && !capabilities.available) {
      setErrorMessage('当前后端没有可用的 Seed-VC 实时推理环境，请检查 GPU、Seed-VC 权重和专用 Python 环境');
      setStatusText('实时引擎未就绪');
      return;
    }
    setErrorMessage('');
    stopMicProbe();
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
      const inputNode = context.createScriptProcessor(4096, 1, 1);
      const muteGain = context.createGain();
      const outputGain = context.createGain();
      muteGain.gain.value = 0;
      outputGain.gain.value = monitor ? 1 : 0;
      const source = context.createMediaStreamSource(stream);
      const session = new SeedVcRealtimeSession();
      const blockFrames = Math.round(context.sampleRate * blockTime / 1000);
      let pending = new Float32Array(0);
      let nextOutputTime = 0;
      let holdBlocks = 0;

      inputNode.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        let rawSq = 0;
        let peak = 0;
        for (const sample of input) {
          rawSq += sample * sample;
          peak = Math.max(peak, Math.abs(sample));
        }
        const rawRms = Math.sqrt(rawSq / Math.max(1, input.length));
        const curDb = Math.max(-60, Math.min(0, 20 * Math.log10(Math.max(rawRms, 1e-6))));
        setInputDb(curDb);
        setVu([Math.min(1, peak * 1.8), Math.min(1, peak * 1.6)]);

        const merged = new Float32Array(pending.length + input.length);
        merged.set(pending);
        merged.set(input, pending.length);
        let offset = 0;
        while (merged.length - offset >= blockFrames) {
          const block = merged.slice(offset, offset + blockFrames);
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
        pending = merged.slice(offset);
      };

      session.connect(
        {
          type: 'start',
          reference_artifact_id: artifactId,
          voice_model_id: selectedRealtimeModelId || capabilities?.model_id || undefined,
          sample_rate: context.sampleRate,
          channels: 1,
          block_ms: blockTime,
          crossfade_ms: crossfade,
          diffusion_steps: diffusionSteps,
          max_prompt_length: maxRefSec,
          fp16: true,
        },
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
              setLatencyMs(Math.round(blockTime + crossfade + inference));
            } else if (event.type === 'error') {
              setErrorMessage(String(event.message ?? 'Seed-VC 实时推理失败'));
              setStatusText('实时推理失败');
              setEnabled(false);
              session.close();
              sessionRef.current = null;
              void cleanupAudio();
            }
          },
        },
      ).then((ready) => {
        setEnabled(true);
        const modeLabel = ready.mode === 'experimental_fallback' ? '实验回退' : '实时';
        const precisionLabel = ready.fp16 === false ? 'FP32' : 'FP16';
        setStatusText(modeLabel + ' · ' + ready.model_id + ' · ' + precisionLabel);
        setLatencyMs(blockTime + crossfade);
      }).catch((error) => {
        setErrorMessage(error instanceof Error ? error.message : '实时会话启动失败');
        session.close();
        sessionRef.current = null;
        setStatusText('启动失败');
        void cleanupAudio();
      });

      source.connect(inputNode);
      inputNode.connect(muteGain);
      muteGain.connect(context.destination);
      outputGain.connect(context.destination);
      audioRuntimeRef.current = { context, stream, source, inputNode, muteGain, outputGain };
      sessionRef.current = session;
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '无法启动麦克风或实时会话');
      setStatusText('启动失败');
      void cleanupAudio();
    }
  };

  useEffect(() => () => { stopMicProbe(); stopRealtime(); }, []);

  const overloaded = enabled && inferMs > blockTime;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 1280, margin: '0 auto' }}>
      {/* Hardware Console Hero */}
      <section
        className="studio-panel"
        style={{
          position: 'relative',
          overflow: 'hidden',
          padding: '24px 26px',
          minHeight: 170,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <img
          src="/assets/realtime-mic-console.jpg"
          alt="Realtime Mic Console"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: 0.44,
            pointerEvents: 'none',
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'linear-gradient(90deg, rgba(9,11,16,0.96) 0%, rgba(9,11,16,0.78) 55%, rgba(9,11,16,0.22) 100%)',
          }}
        />
        <div style={{ position: 'relative', zIndex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <Radio size={15} color="#38bdf8" />
            <span style={{ fontSize: 11.5, color: '#7dd3fc' }}>
              低延迟实时麦克风引擎
            </span>
          </div>
          <h1 style={{ margin: 0, fontSize: 24 }}>麦克风实时变声控制台</h1>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
            独立实时音频管线，不占用歌曲离线项目状态；支持 VB-Cable / VoiceMeeter 虚拟麦克风路由。
          </p>
        </div>

        <button
          className={enabled ? 'btn' : 'btn btn-primary'}
          onClick={enabled ? stopRealtime : startRealtime}
          style={{
            position: 'relative',
            zIndex: 1,
            height: 46,
            padding: '0 22px',
            borderColor: enabled ? 'rgba(251,113,133,0.5)' : undefined,
            color: enabled ? '#fda4af' : undefined,
          }}
        >
          <Power size={16} />
          {enabled ? '停止实时变声' : '启动实时变声引擎'}
        </button>
      </section>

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
          单块推理耗时 ({inferMs} ms) 已超出分块时长 ({blockTime} ms)，请调低扩散步数或增大分块时长避免爆音。
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 18 }}>
        <div className="studio-panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="studio-well" style={{ padding: 12 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>音频输入设备（麦克风）</div>
              <select
                value={selectedInputId}
                onChange={(event) => setSelectedInputId(event.target.value)}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: '#121620',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-medium)',
                }}
              >
                <option value="">默认输入设备</option>
                {inputDevices.map((device, index) => (
                  <option key={device.deviceId || 'input-' + index} value={device.deviceId}>
                    {device.label || '输入设备 ' + (index + 1)}
                  </option>
                ))}
              </select>
            </div>
            <div className="studio-well" style={{ padding: 12 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>音频输出设备（虚拟麦克风）</div>
              <select
                value={selectedOutputId}
                onChange={(event) => setSelectedOutputId(event.target.value)}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: '#121620',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-medium)',
                }}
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

          <div className="studio-well" style={{ padding: 12 }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>实时模型</div>
            <select
              value={selectedRealtimeModelId}
              onChange={(event) => setSelectedRealtimeModelId(event.target.value)}
              disabled={enabled || realtimeModels.length === 0}
              style={{
                width: '100%',
                padding: '8px 10px',
                borderRadius: 8,
                background: '#121620',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-medium)',
                opacity: enabled || realtimeModels.length === 0 ? 0.65 : 1,
              }}
            >
              {realtimeModels.length === 0 ? (
                <option value="">暂无可用实时模型</option>
              ) : (
                realtimeModels.map((model) => {
                  const modeLabel = model.realtime_mode === 'experimental_fallback' ? '实验回退' : '实时';
                  const rateLabel = model.sample_rate ? ' · ' + model.sample_rate / 1000 + ' kHz' : '';
                  return (
                    <option key={model.id} value={model.id}>
                      {model.name} · {modeLabel}{rateLabel}
                    </option>
                  );
                })
              )}
            </select>
            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 6 }}>
              会话启动时会把这里选择的模型 ID 发送给后端
            </div>
          </div>

          <div className="studio-well" style={{ padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>目标参考音色（支持直接复用历史音色库）</span>
              {capabilities && (
                <span className="mono" style={{ fontSize: 10.5, color: capabilities.available ? '#34d399' : '#fbbf24' }}>
                  {capabilities.available ? `后端就绪 · ${capabilities.model_id ?? capabilities.mode}` : '实时引擎未就绪'}
                </span>
              )}
            </div>
            <select
              value={referenceArtifactId ?? selectedVoice}
              onChange={(e) => {
                const val = e.target.value;
                const vaultMatch = vaultRefs.find((item) => item.artifact_id === val);
                if (vaultMatch) {
                  setReferenceArtifactId(vaultMatch.artifact_id);
                  setReferenceName(vaultMatch.filename);
                  setStatusText('已选择历史参考音色');
                } else {
                  const voiceMatch = voices.find((v) => v.id === val || v.artifact_id === val);
                  setSelectedVoice(voiceMatch?.id ?? val);
                  if (voiceMatch?.artifact_id && knownReferenceIdsRef.current.has(voiceMatch.artifact_id)) {
                    setReferenceArtifactId(voiceMatch.artifact_id);
                    setReferenceName(voiceMatch.name);
                  } else {
                    setReferenceArtifactId(null);
                    setReferenceName('未上传实时参考音频');
                  }
                }
              }}
              style={{
                width: '100%',
                padding: '8px 10px',
                borderRadius: 8,
                background: '#121620',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-medium)',
              }}
            >
              {vaultRefs.length > 0 && (
                <optgroup label="真实历史参考音频（可直接启动实时变声）">
                  {vaultRefs.map((item) => (
                    <option key={item.artifact_id} value={item.artifact_id}>
                      {item.filename} · {item.project_name}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="本地音色预设">
                {voices.map((v) => (
                  <option key={v.id} value={v.artifact_id ?? v.id}>
                    {v.name} ({v.engine.toUpperCase()})
                  </option>
                ))}
              </optgroup>
            </select>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
              <button className="btn" onClick={() => referenceInputRef.current?.click()} disabled={uploadingReference}>
                <UploadCloud size={14} /> {uploadingReference ? '上传中…' : '上传实时参考音频'}
              </button>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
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
          </div>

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
              label="交叉淡化"
              value={crossfade}
              min={20}
              max={120}
              step={10}
              defaultValue={40}
              unit=" ms"
              accent="cyan"
              onChange={setCrossfade}
            />
            <RotaryKnob
              label="扩散步数"
              value={diffusionSteps}
              min={4}
              max={40}
              step={2}
              defaultValue={8}
              unit=" 步"
              accent="violet"
              onChange={setDiffusionSteps}
            />
            <RotaryKnob
              label="最大参考时长"
              value={maxRefSec}
              min={1}
              max={15}
              step={1}
              defaultValue={10}
              unit=" 秒"
              accent="cyan"
              onChange={setMaxRefSec}
            />
          </div>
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
              <div className="mono" style={{ fontSize: 24, fontWeight: 700, color: '#38bdf8', marginTop: 4 }}>
                {enabled && latencyMs !== null ? latencyMs + ' ms' : '-- ms'}
              </div>
            </div>
            <div className="studio-well" style={{ padding: 14 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>单块推理耗时</div>
              <div
                className="mono"
                style={{
                  fontSize: 24,
                  fontWeight: 700,
                  color: overloaded ? '#fb7185' : '#34d399',
                  marginTop: 4,
                }}
              >
                {enabled ? `${inferMs} ms` : '-- ms'}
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
  );
};
