import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  Layers,
  Mic2,
  Pause,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  Square,
  Terminal,
  UploadCloud,
  Volume2,
  Wand2,
} from 'lucide-react';
import { useProjectStore } from '@/stores/projectStore';
import { useModelStore } from '@/stores/modelStore';
import { useTaskStore } from '@/stores/taskStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { StepPipeline } from '@/components/StepPipeline';
import { WaveformCanvas } from '@/components/WaveformCanvas';
import { RotaryKnob } from '@/components/RotaryKnob';
import { VuMeter } from '@/components/VuMeter';

export const ProjectWorkbenchPage: React.FC = () => {
  const {
    currentProject,
    activeStep,
    selectedEngine,
    separationParams,
    rvcParams,
    seedVcParams,
    mixParams,
    abMode,
    setActiveStep,
    setProjectName,
    setSelectedEngine,
    updateSeparation,
    updateRvc,
    updateSeedVc,
    updateMix,
    setAbMode,
  } = useProjectStore();

  const { voices, addVoice } = useModelStore();
  const { activeJob, logs, simulateStageJob, cancelActiveJob } = useTaskStore();
  const { runtimeMode, runtime } = useSettingsStore();

  const [playing, setPlaying] = useState(false);
  const [playProgress, setPlayProgress] = useState(0.28);
  const [vu, setVu] = useState<[number, number]>([0.12, 0.1]);
  const [customRefSample, setCustomRefSample] = useState<{
    name: string;
    durationSec: number;
    sizeKb: number;
    saved?: boolean;
  } | null>(null);
  const [recordingRef, setRecordingRef] = useState(false);
  const refFileInputRef = useRef<HTMLInputElement | null>(null);
  const [sourceFile, setSourceFile] = useState({
    name: currentProject.source_filename ?? '夜航船_原唱母带_48k.wav',
    duration: '03:48',
    sampleRate: '48.0 kHz',
    channels: '立体声 · 24位',
    sizeMb: '41.8 MB',
  });
  const [completedMax, setCompletedMax] = useState(4);
  const [convDirty, setConvDirty] = useState(false);
  const [snippetLen, setSnippetLen] = useState<5 | 10 | 15>(10);
  const [snippetReady, setSnippetReady] = useState(false);
  const [snippetAb, setSnippetAb] = useState<'original' | 'converted'>('converted');
  const [showLogs, setShowLogs] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!playing) {
      setVu([0.08, 0.06]);
      return;
    }
    const timer = setInterval(() => {
      setPlayProgress((p) => (p >= 0.995 ? 0 : p + 0.0045));
      setVu([
        Math.min(0.96, 0.35 + Math.random() * 0.55),
        Math.min(0.94, 0.32 + Math.random() * 0.56),
      ]);
    }, 90);
    return () => clearInterval(timer);
  }, [playing]);

  const handleFilePicked = (file?: File) => {
    if (!file) return;
    setSourceFile({
      name: file.name,
      duration: '03:32',
      sampleRate: '44.1 kHz',
      channels: '立体声',
      sizeMb: `${(file.size / 1024 / 1024).toFixed(1)} MB`,
    });
  };

  const filteredVoices = voices.filter((v) => v.engine === selectedEngine);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 1360, margin: '0 auto' }}>
      {/* Hero Studio Header Banner */}
      <section
        className="studio-panel"
        style={{
          position: 'relative',
          overflow: 'hidden',
          minHeight: 158,
          padding: '22px 26px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 24,
        }}
      >
        <img
          src="/assets/hero-studio-wave.jpg"
          alt="Studio Backdrop"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: 0.42,
            pointerEvents: 'none',
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(90deg, rgba(10,12,17,0.96) 0%, rgba(10,12,17,0.84) 52%, rgba(10,12,17,0.28) 100%)',
            pointerEvents: 'none',
          }}
        />

        <div style={{ position: 'relative', zIndex: 1, maxWidth: 640 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <span
              style={{
                fontSize: 11,
                padding: '3px 9px',
                borderRadius: 999,
                background: 'rgba(245,166,35,0.16)',
                border: '1px solid var(--border-amber)',
                color: 'var(--accent-amber-bright)',
              }}
            >
              歌曲变声工作台
            </span>
            <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              {runtimeMode === 'desktop'
                ? `本地推理 · ${runtime.gpu?.name ?? 'RTX 5070'}`
                : `个人云端节点 · ${runtime.gpu?.name ?? '远程显卡'}`}
            </span>
          </div>

          <input
            value={currentProject.name}
            onChange={(e) => setProjectName(e.target.value)}
            aria-label="项目名称"
            style={{
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--text-primary)',
              fontSize: 24,
              fontWeight: 700,
              letterSpacing: '-0.02em',
              width: '100%',
            }}
          />
          <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
            全流程母带级人声替换：BS-RoFormer 干湿分离 → RVC / Seed-VC 声纹迁移 → 采样对齐与双轨混音导出。
          </p>
        </div>

        <div style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="btn" onClick={() => setShowLogs((v) => !v)}>
            <Terminal size={15} /> {showLogs ? '隐藏日志' : '引擎日志'}
          </button>
          <button
            className="btn btn-primary"
            onClick={() =>
              simulateStageJob(
                currentProject.id,
                'separation',
                'separating',
                'BS-RoFormer + Seed-VC',
                '全流程自动处理',
                () => setCompletedMax(5)
              )
            }
          >
            <Wand2 size={15} /> 一键全流程
          </button>
        </div>
      </section>

      {/* 5-Stage Pipeline */}
      <StepPipeline
        activeStep={activeStep}
        completedMax={completedMax}
        onSelect={setActiveStep}
      />

      {/* Main Split Console: Left Stage Controls + Right Live Telemetry & Multi-track Monitor */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.55fr) minmax(320px, 0.95fr)', gap: 18 }}>
        {/* Left Stage Card */}
        <div className="studio-panel" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 18 }}>
          {activeStep === 1 && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 17 }}>01 · 导入原唱音频</h2>
                  <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                    支持 WAV / FLAC / MP3 / M4A / OGG / Opus，自动校验采样率、声道与 SHA256
                  </p>
                </div>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {runtimeMode === 'desktop' ? '本地直传模式' : '云端预签名直传'}
                </span>
              </div>

              <div
                onClick={() => fileInputRef.current?.click()}
                style={{
                  position: 'relative',
                  overflow: 'hidden',
                  borderRadius: 16,
                  border: '1px dashed rgba(245,166,35,0.42)',
                  background: 'rgba(9, 11, 16, 0.85)',
                  padding: '28px 20px',
                  textAlign: 'center',
                  cursor: 'pointer',
                  minHeight: 196,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 10,
                }}
              >
                <img
                  src="/assets/dropzone-vinyl-orb.jpg"
                  alt="Acoustic Dropzone"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    opacity: 0.34,
                    pointerEvents: 'none',
                  }}
                />
                <div style={{ position: 'relative', zIndex: 1 }}>
                  <UploadCloud size={28} color="#f5a623" style={{ marginBottom: 6 }} />
                  <div style={{ fontSize: 15, fontWeight: 600 }}>拖拽原唱歌曲到此，或点击选择音频文件</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                    当前已载入：{sourceFile.name} · {sourceFile.sampleRate} · {sourceFile.sizeMb}
                  </div>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*"
                  style={{ display: 'none' }}
                  onChange={(e) => handleFilePicked(e.target.files?.[0])}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
                {[
                  { k: '时长', v: sourceFile.duration },
                  { k: '采样率', v: sourceFile.sampleRate },
                  { k: '声道位深', v: sourceFile.channels },
                  { k: '文件体积', v: sourceFile.sizeMb },
                ].map((m) => (
                  <div key={m.k} className="studio-well" style={{ padding: '10px 12px' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{m.k}</div>
                    <div className="mono" style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>
                      {m.v}
                    </div>
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button className="btn btn-primary" onClick={() => setActiveStep(2)}>
                  下一步：分离人声与伴奏 →
                </button>
              </div>
            </>
          )}

          {activeStep === 2 && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 17 }}>02 · UVR5 人声与伴奏分离</h2>
                  <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                    基于 audio-separator，输出无损 vocals.wav 与 instrumental.wav 并自动缓存
                  </p>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={separationParams.skip_with_existing_inst}
                    onChange={(e) => updateSeparation({ skip_with_existing_inst: e.target.checked })}
                  />
                  使用已有伴奏跳过分离
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="studio-well" style={{ padding: 14 }}>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>分离模型</div>
                  <select
                    value={separationParams.model_id}
                    onChange={(e) => updateSeparation({ model_id: e.target.value })}
                    style={{
                      width: '100%',
                      padding: '9px 10px',
                      borderRadius: 8,
                      background: '#121620',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-medium)',
                    }}
                  >
                    <option value="bs-roformer">BS-RoFormer ep_317 SDR 12.97（旗舰人声）</option>
                    <option value="uvr-mdx-net-inst-hq5">UVR-MDX-NET Inst HQ 5（高速伴奏）</option>
                  </select>
                </div>

                <div className="studio-well" style={{ padding: 14 }}>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>质量预设</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {(
                      [
                        ['vocal_quality', '母带人声'],
                        ['fast_preview', '极速预览'],
                        ['karaoke_clean', '纯净伴奏'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        className="btn"
                        onClick={() => updateSeparation({ preset: id })}
                        style={{
                          flex: 1,
                          height: 34,
                          fontSize: 12,
                          borderColor:
                            separationParams.preset === id ? 'var(--border-amber)' : undefined,
                          background:
                            separationParams.preset === id ? 'rgba(245,166,35,0.16)' : undefined,
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 16 }}>
                <label className="studio-well" style={{ flex: 1, padding: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                  <span>开启去混响 · 现场录音推荐</span>
                  <input
                    type="checkbox"
                    checked={separationParams.dereverb}
                    onChange={(e) => updateSeparation({ dereverb: e.target.checked })}
                  />
                </label>
                <label className="studio-well" style={{ flex: 1, padding: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                  <span>开启人声降噪</span>
                  <input
                    type="checkbox"
                    checked={separationParams.denoise}
                    onChange={(e) => updateSeparation({ denoise: e.target.checked })}
                  />
                </label>
              </div>

              {/* Stem Previews */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="studio-well" style={{ padding: '10px 14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: 12 }}>
                    <span style={{ color: '#38bdf8', fontWeight: 600 }}>人声干声轨 · vocals.wav</span>
                    <span className="mono" style={{ color: 'var(--text-muted)' }}>44.1 kHz · 立体声</span>
                  </div>
                  <WaveformCanvas seed={2} progress={playProgress} color="#38bdf8" height={46} playing={playing} onSeek={setPlayProgress} />
                </div>

                <div className="studio-well" style={{ padding: '10px 14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: 12 }}>
                    <span style={{ color: '#a78bfa', fontWeight: 600 }}>纯净伴奏轨 · instrumental.wav</span>
                    <span className="mono" style={{ color: 'var(--text-muted)' }}>44.1 kHz · 立体声</span>
                  </div>
                  <WaveformCanvas seed={5} progress={playProgress} color="#a78bfa" height={46} playing={playing} onSeek={setPlayProgress} />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <button
                  className="btn btn-cyan"
                  onClick={() =>
                    simulateStageJob(
                      currentProject.id,
                      'separation',
                      'separating',
                      separationParams.model_id,
                      'UVR5 人声分离',
                      () => setCompletedMax((m) => Math.max(m, 2))
                    )
                  }
                >
                  <Layers size={15} /> 开始 / 重新分离
                </button>
                <button className="btn btn-primary" onClick={() => setActiveStep(3)}>
                  下一步：选择目标音色 →
                </button>
              </div>
            </>
          )}

          {activeStep === 3 && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 17 }}>03 · 选择变声引擎与音色参数</h2>
                  <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                    同一工作台无缝切换 Seed-VC（零样本参考）与 RVC（定制模型权重）
                  </p>
                </div>

                <div className="studio-well" style={{ display: 'inline-flex', padding: 3, gap: 4 }}>
                  <button
                    className="btn"
                    onClick={() => {
                      setSelectedEngine('seedvc');
                      setConvDirty(true);
                    }}
                    style={{
                      height: 30,
                      border: 'none',
                      background: selectedEngine === 'seedvc' ? 'rgba(56,189,248,0.22)' : 'transparent',
                      color: selectedEngine === 'seedvc' ? '#7dd3fc' : 'var(--text-secondary)',
                    }}
                  >
                    Seed-VC 零样本
                  </button>
                  <button
                    className="btn"
                    onClick={() => {
                      setSelectedEngine('rvc');
                      setConvDirty(true);
                    }}
                    style={{
                      height: 30,
                      border: 'none',
                      background: selectedEngine === 'rvc' ? 'rgba(167,139,250,0.22)' : 'transparent',
                      color: selectedEngine === 'rvc' ? '#ddd6fe' : 'var(--text-secondary)',
                    }}
                  >
                    RVC v2 模型
                  </button>
                </div>
              </div>

              {/* Seed-VC Reference Sample Upload / Record Panel */}
              {selectedEngine === 'seedvc' && (
                <div
                  className="studio-well"
                  style={{
                    padding: 14,
                    borderColor: customRefSample ? 'var(--border-amber)' : 'var(--border-medium)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div>
                      <span style={{ fontSize: 13, fontWeight: 600 }}>自定义参考音频样本</span>
                      <span style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginLeft: 8 }}>
                        推荐 5–15 秒纯净目标干声，零样本直接克隆音色
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button className="btn" onClick={() => refFileInputRef.current?.click()}>
                        <UploadCloud size={14} /> 上传参考样本
                      </button>
                      <button
                        className="btn"
                        onClick={() => {
                          if (recordingRef) {
                            setRecordingRef(false);
                            setCustomRefSample({ name: '麦克风参考干声.wav', durationSec: 8.4, sizeKb: 1480 });
                          } else {
                            setRecordingRef(true);
                          }
                        }}
                      >
                        <Mic2 size={14} /> {recordingRef ? '停止录制' : '录制参考干声'}
                      </button>
                      <input
                        ref={refFileInputRef}
                        type="file"
                        accept="audio/*"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          setCustomRefSample({
                            name: f.name,
                            durationSec: 11.2,
                            sizeKb: Math.max(1, Math.round(f.size / 1024)),
                          });
                        }}
                      />
                    </div>
                  </div>

                  {customRefSample ? (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                      <span className="mono">
                        已载入：{customRefSample.name} · {customRefSample.durationSec} 秒 · {customRefSample.sizeKb} KB
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {!customRefSample.saved && (
                          <button
                            className="btn"
                            onClick={() => {
                              const clean = customRefSample.name.replace(/\.[^.]+$/, '');
                              const id = `voice_ref_${Date.now().toString(36)}`;
                              addVoice({
                                id,
                                name: clean,
                                engine: 'seedvc',
                                sample_rate: 44100,
                                tags: ['自定义样本', '零样本'],
                                cover_image: '/assets/voice-cover-amber.jpg',
                                accent: 'amber',
                                subtitle: `Seed-VC 自定义参考 · ${customRefSample.durationSec}秒 干声`,
                                duration_sec: customRefSample.durationSec,
                                created_at: new Date().toISOString(),
                              });
                              updateSeedVc({ voice_id: id });
                              setCustomRefSample({ ...customRefSample, saved: true });
                            }}
                          >
                            存入音色库
                          </button>
                        )}
                        <button className="btn btn-ghost" onClick={() => setCustomRefSample(null)}>
                          移除
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      onClick={() => refFileInputRef.current?.click()}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 6,
                        border: '1px dashed var(--border-medium)',
                        fontSize: 12,
                        color: 'var(--text-secondary)',
                        cursor: 'pointer',
                      }}
                    >
                      点击或拖入目标人声干声文件（WAV / MP3 / FLAC），无需训练即可用于 Seed-VC 变声
                    </div>
                  )}
                </div>
              )}

              {/* Voice Cards Grid with Generated Art */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                {filteredVoices.map((voice) => {
                  const selected =
                    selectedEngine === 'seedvc'
                      ? seedVcParams.voice_id === voice.id
                      : rvcParams.voice_id === voice.id;
                  return (
                    <button
                      key={voice.id}
                      onClick={() =>
                        selectedEngine === 'seedvc'
                          ? updateSeedVc({ voice_id: voice.id })
                          : updateRvc({ voice_id: voice.id })
                      }
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: 12,
                        borderRadius: 14,
                        textAlign: 'left',
                        cursor: 'pointer',
                        background: selected ? 'rgba(245,166,35,0.1)' : 'rgba(255,255,255,0.025)',
                        border: selected
                          ? '1px solid var(--border-amber)'
                          : '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <img
                        src={voice.cover_image}
                        alt={voice.name}
                        style={{ width: 58, height: 58, borderRadius: 11, objectFit: 'cover', flexShrink: 0 }}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 600 }}>{voice.name}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                          {voice.subtitle}
                        </div>
                        <div style={{ display: 'flex', gap: 5, marginTop: 6, flexWrap: 'wrap' }}>
                          {voice.tags.map((t) => (
                            <span
                              key={t}
                              className="mono"
                              style={{
                                fontSize: 10,
                                padding: '2px 6px',
                                borderRadius: 99,
                                background: 'rgba(255,255,255,0.06)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Hardware Rotary Knobs */}
              <div
                className="studio-well"
                style={{
                  padding: '18px 14px',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                  gap: 12,
                }}
              >
                {selectedEngine === 'seedvc' ? (
                  <>
                    <RotaryKnob
                      label="扩散步数"
                      value={seedVcParams.diffusion_steps}
                      min={10}
                      max={100}
                      step={5}
                      defaultValue={35}
                      accent="cyan"
                      formatValue={(v) => `${v} 步`}
                      onChange={(v) => updateSeedVc({ diffusion_steps: v })}
                    />
                    <RotaryKnob
                      label="半音升降"
                      value={seedVcParams.pitch_shift}
                      min={-12}
                      max={12}
                      step={1}
                      defaultValue={0}
                      accent="amber"
                      formatValue={(v) => `${v > 0 ? '+' : ''}${v} 半音`}
                      onChange={(v) => updateSeedVc({ pitch_shift: v })}
                    />
                    <RotaryKnob
                      label="语速缩放"
                      value={seedVcParams.length_adjust}
                      min={0.7}
                      max={1.3}
                      step={0.05}
                      defaultValue={1.0}
                      accent="violet"
                      formatValue={(v) => `${v.toFixed(2)}×`}
                      onChange={(v) => updateSeedVc({ length_adjust: v })}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 10 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={seedVcParams.f0_condition}
                          onChange={(e) => updateSeedVc({ f0_condition: e.target.checked })}
                        />
                        启用歌声 F0 条件
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--text-secondary)' }}>
                        <input
                          type="checkbox"
                          checked={seedVcParams.auto_f0_adjust}
                          onChange={(e) => updateSeedVc({ auto_f0_adjust: e.target.checked })}
                        />
                        自动音高匹配
                      </label>
                    </div>
                  </>
                ) : (
                  <>
                    <RotaryKnob
                      label="半音升降"
                      value={rvcParams.pitch_shift}
                      min={-12}
                      max={12}
                      step={1}
                      defaultValue={0}
                      accent="amber"
                      formatValue={(v) => `${v > 0 ? '+' : ''}${v} 半音`}
                      onChange={(v) => updateRvc({ pitch_shift: v })}
                    />
                    <RotaryKnob
                      label="音色特征占比"
                      value={rvcParams.index_rate}
                      min={0}
                      max={1}
                      step={0.05}
                      defaultValue={0.75}
                      accent="violet"
                      formatValue={(v) => v.toFixed(2)}
                      onChange={(v) => updateRvc({ index_rate: v })}
                    />
                    <RotaryKnob
                      label="清辅音保护"
                      value={rvcParams.protect}
                      min={0}
                      max={0.5}
                      step={0.01}
                      defaultValue={0.33}
                      accent="cyan"
                      formatValue={(v) => v.toFixed(2)}
                      onChange={(v) => updateRvc({ protect: v })}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 6 }}>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>F0 基频算法</span>
                      <select
                        value={rvcParams.f0_method}
                        onChange={(e) =>
                          updateRvc({ f0_method: e.target.value as 'rmvpe' | 'crepe' | 'fcpe' })
                        }
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          background: '#121620',
                          color: 'var(--text-primary)',
                          border: '1px solid var(--border-medium)',
                        }}
                      >
                        <option value="rmvpe">RMVPE（歌声推荐）</option>
                        <option value="fcpe">FCPE（低延迟）</option>
                        <option value="crepe">CREPE（高精度）</option>
                      </select>
                    </div>
                  </>
                )}
              </div>

              {/* Snippet Preview Strip before full song conversion */}
              <div
                className="studio-well"
                style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 600 }}>片段快速试听</span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      区间 00:45 – 00:{45 + snippetLen}
                    </span>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      {([5, 10, 15] as const).map((sec) => (
                        <button
                          key={sec}
                          className="btn mono"
                          style={{
                            height: 24,
                            padding: '0 8px',
                            fontSize: 11,
                            borderColor: snippetLen === sec ? 'var(--border-amber)' : undefined,
                          }}
                          onClick={() => setSnippetLen(sec)}
                        >
                          {sec} 秒
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    className="btn"
                    onClick={() =>
                      simulateStageJob(
                        currentProject.id,
                        'voice_conversion',
                        'converting',
                        selectedEngine.toUpperCase(),
                        `片段试听（${snippetLen} 秒）`,
                        () => setSnippetReady(true)
                      )
                    }
                  >
                    <Play size={13} /> {snippetReady ? '重新试听片段' : `试听片段（${snippetLen} 秒）`}
                  </button>
                </div>

                {snippetReady && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <div style={{ display: 'inline-flex', gap: 6 }}>
                      <button
                        className="btn"
                        style={{ height: 26, fontSize: 11.5, borderColor: snippetAb === 'original' ? 'var(--border-cyan)' : undefined }}
                        onClick={() => setSnippetAb('original')}
                      >
                        A · 原声片段
                      </button>
                      <button
                        className="btn"
                        style={{ height: 26, fontSize: 11.5, borderColor: snippetAb === 'converted' ? 'var(--border-amber)' : undefined }}
                        onClick={() => setSnippetAb('converted')}
                      >
                        B · 变声试听
                      </button>
                    </div>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--accent-emerald)' }}>
                      片段试听已就绪
                    </span>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                {convDirty ? (
                  <>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      参数已调整，可先试听片段，满意后再变换整首
                    </span>
                    <button
                      className="btn btn-primary"
                      onClick={() =>
                        simulateStageJob(
                          currentProject.id,
                          'voice_conversion',
                          'converting',
                          selectedEngine.toUpperCase(),
                          `${selectedEngine.toUpperCase()} 整首人声变换`,
                          () => {
                            setCompletedMax((m) => Math.max(m, 4));
                            setConvDirty(false);
                            setActiveStep(4);
                          }
                        )
                      }
                    >
                      <Sparkles size={15} /> 变换整首人声
                    </button>
                  </>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <button
                        className="btn"
                        onClick={() =>
                          simulateStageJob(
                            currentProject.id,
                            'voice_conversion',
                            'converting',
                            selectedEngine.toUpperCase(),
                            `${selectedEngine.toUpperCase()} 整首人声变换`,
                            () => {
                              setCompletedMax((m) => Math.max(m, 4));
                              setActiveStep(4);
                            }
                          )
                        }
                      >
                        <RotateCcw size={14} /> 重新变换整首
                      </button>
                      <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        整首变声已缓存，可直接进入对比
                      </span>
                    </div>
                    <button className="btn btn-primary" onClick={() => setActiveStep(4)}>
                      继续对比试听 →
                    </button>
                  </>
                )}
              </div>
            </>
          )}

          {activeStep === 4 && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 17 }}>04 · 变声结果与 A/B 试听对比</h2>
                  <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                    实时无缝切换原始干声与变换后人声，已自动完成采样率统一与首尾时间对齐
                  </p>
                </div>

                <div className="studio-well" style={{ display: 'inline-flex', padding: 3, gap: 4 }}>
                  <button
                    className="btn"
                    onClick={() => setAbMode('original')}
                    style={{
                      height: 30,
                      border: 'none',
                      background: abMode === 'original' ? 'rgba(56,189,248,0.22)' : 'transparent',
                      color: abMode === 'original' ? '#7dd3fc' : 'var(--text-secondary)',
                    }}
                  >
                    A · 原始人声
                  </button>
                  <button
                    className="btn"
                    onClick={() => setAbMode('converted')}
                    style={{
                      height: 30,
                      border: 'none',
                      background: abMode === 'converted' ? 'rgba(245,166,35,0.22)' : 'transparent',
                      color: abMode === 'converted' ? 'var(--accent-amber-bright)' : 'var(--text-secondary)',
                    }}
                  >
                    B · 变声人声
                  </button>
                </div>
              </div>

              <div className="studio-well" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: abMode === 'converted' ? '#f5a623' : '#38bdf8' }}>
                    当前监听：{abMode === 'converted' ? 'B 轨 · 变声人声 (seedvc_vocal.wav)' : 'A 轨 · 原始人声 (vocals.wav)'}
                  </span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--accent-emerald)' }}>
                    时间偏移修正 0.00 ms · 时长校验通过
                  </span>
                </div>
                <WaveformCanvas
                  seed={abMode === 'converted' ? 9 : 2}
                  progress={playProgress}
                  color={abMode === 'converted' ? '#f5a623' : '#38bdf8'}
                  height={92}
                  playing={playing}
                  onSeek={setPlayProgress}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn" onClick={() => setActiveStep(3)}>
                    <RotateCcw size={14} /> 调整参数重跑
                  </button>
                  <button className="btn">
                    <Download size={14} /> 下载变声人声
                  </button>
                </div>
                <button className="btn btn-primary" onClick={() => setActiveStep(5)}>
                  进入混音与母带导出 →
                </button>
              </div>
            </>
          )}

          {activeStep === 5 && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 17 }}>05 · 人声优化与混音导出</h2>
                  <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                    一键套用融合预设并精调清晰度、自然空间感与伴奏退后深度，支持片段试听与整首母带导出
                  </p>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={mixParams.auto_loudness}
                    onChange={(e) => updateMix({ auto_loudness: e.target.checked })}
                  />
                  自动响度均衡
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
                {(
                  [
                    ['standard', '标准', '只按人声和音乐音量混合', { auto_balance: false, music_ducking: false, ducking_db: 0, clarity: 0, naturalness: 0 }],
                    ['natural', '自然融合', '自动平衡音量，音乐在人声出现时稍微退后', { auto_balance: true, music_ducking: true, ducking_db: 4, clarity: 0.35, naturalness: 0.25 }],
                    ['clear', '人声清楚', '让人声更容易听清', { auto_balance: true, music_ducking: true, ducking_db: 5, clarity: 0.65, naturalness: 0.15 }],
                    ['soft', '柔和', '让人声更柔和，保留更多音乐氛围', { auto_balance: true, music_ducking: true, ducking_db: 3, clarity: 0.25, naturalness: 0.45 }],
                  ] as const
                ).map(([id, name, desc, defs]) => (
                  <button
                    key={id}
                    className="studio-well"
                    onClick={() => updateMix({ preset: id, ...defs })}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      cursor: 'pointer',
                      borderColor: mixParams.preset === id ? 'var(--border-amber)' : 'var(--border-subtle)',
                      background: mixParams.preset === id ? 'rgba(229,154,60,0.1)' : undefined,
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{name}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.4 }}>{desc}</div>
                  </button>
                ))}
              </div>

              <div className="studio-well" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>人声融合精调</span>
                  <div style={{ display: 'flex', gap: 16, fontSize: 12 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={mixParams.auto_balance}
                        onChange={(e) => updateMix({ auto_balance: e.target.checked })}
                      />
                      自动音量平衡
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={mixParams.music_ducking}
                        onChange={(e) => updateMix({ music_ducking: e.target.checked })}
                      />
                      音乐自动退后
                    </label>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14 }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 6 }}>
                      <span style={{ color: 'var(--text-secondary)' }}>人声清晰度</span>
                      <span className="mono">{Math.round(mixParams.clarity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={mixParams.clarity}
                      onChange={(e) => updateMix({ clarity: Number(e.target.value) })}
                      style={{ width: '100%' }}
                    />
                  </div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 6 }}>
                      <span style={{ color: 'var(--text-secondary)' }}>自然空间感</span>
                      <span className="mono">{Math.round(mixParams.naturalness * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={mixParams.naturalness}
                      onChange={(e) => updateMix({ naturalness: Number(e.target.value) })}
                      style={{ width: '100%' }}
                    />
                  </div>
                  <div style={{ opacity: mixParams.music_ducking ? 1 : 0.45 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 6 }}>
                      <span style={{ color: 'var(--text-secondary)' }}>伴奏退后深度</span>
                      <span className="mono">{mixParams.ducking_db.toFixed(1)} dB</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={12}
                      step={0.5}
                      disabled={!mixParams.music_ducking}
                      value={mixParams.ducking_db}
                      onChange={(e) => updateMix({ ducking_db: Number(e.target.value) })}
                      style={{ width: '100%' }}
                    />
                  </div>
                </div>
              </div>

              <div className="studio-well" style={{ padding: 18, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
                <RotaryKnob
                  label="人声增益"
                  value={mixParams.vocal_gain_db}
                  min={-24}
                  max={24}
                  step={0.5}
                  defaultValue={0}
                  accent="amber"
                  formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
                  onChange={(v) => updateMix({ vocal_gain_db: v })}
                />
                <RotaryKnob
                  label="伴奏增益"
                  value={mixParams.instrumental_gain_db}
                  min={-24}
                  max={24}
                  step={0.5}
                  defaultValue={0}
                  accent="cyan"
                  formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
                  onChange={(v) => updateMix({ instrumental_gain_db: v })}
                />
                <RotaryKnob
                  label="淡入时长"
                  value={mixParams.fade_in_ms}
                  min={0}
                  max={3000}
                  step={100}
                  defaultValue={0}
                  accent="violet"
                  formatValue={(v) => `${v} ms`}
                  onChange={(v) => updateMix({ fade_in_ms: v })}
                />
                <RotaryKnob
                  label="淡出时长"
                  value={mixParams.fade_out_ms}
                  min={0}
                  max={5000}
                  step={100}
                  defaultValue={0}
                  accent="violet"
                  formatValue={(v) => `${v} ms`}
                  onChange={(v) => updateMix({ fade_out_ms: v })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: 12 }}>
                <div className="studio-well" style={{ padding: 12 }}>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>导出格式</div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {(['wav', 'mp3'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        className="btn"
                        onClick={() => updateMix({ format: fmt })}
                        style={{
                          flex: 1,
                          borderColor: mixParams.format === fmt ? 'var(--border-amber)' : undefined,
                          background: mixParams.format === fmt ? 'rgba(229,154,60,0.16)' : undefined,
                        }}
                      >
                        {fmt.toUpperCase()} {fmt === 'wav' ? '无损母带' : '320kbps'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="studio-well" style={{ padding: 12 }}>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>输出采样率</div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {([22050, 44100, 48000] as const).map((sr) => (
                      <button
                        key={sr}
                        className="btn mono"
                        onClick={() => updateMix({ sample_rate: sr })}
                        style={{
                          flex: 1,
                          borderColor: mixParams.sample_rate === sr ? 'var(--border-cyan)' : undefined,
                          background: mixParams.sample_rate === sr ? 'rgba(95,168,211,0.16)' : undefined,
                        }}
                      >
                        {sr / 1000} kHz
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <button className="btn">
                  <FolderOpen size={15} /> {runtimeMode === 'desktop' ? '打开本地输出目录' : '复制云端分享链接'}
                </button>
                <button
                  className="btn btn-primary"
                  onClick={() =>
                    simulateStageJob(
                      currentProject.id,
                      'mixing',
                      'exporting',
                      'MixerEngine',
                      `混音并导出 ${mixParams.format.toUpperCase()}`,
                      () => setCompletedMax(5)
                    )
                  }
                >
                  <Download size={15} /> 混音并导出完整歌曲
                </button>
              </div>
            </>
          )}
        </div>

        {/* Right Column: Transport Deck, Live Meters & Task Monitor */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="studio-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 14, fontWeight: 600 }}>
                <Volume2 size={16} color="#f5a623" /> 主监听母线
              </span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                {Math.floor(playProgress * 228 / 60)
                  .toString()
                  .padStart(2, '0')}
                :
                {Math.floor((playProgress * 228) % 60)
                  .toString()
                  .padStart(2, '0')}{' '}
                / 03:48
              </span>
            </div>

            <WaveformCanvas
              seed={7}
              progress={playProgress}
              color="#f5a623"
              height={68}
              playing={playing}
              onSeek={setPlayProgress}
            />

            <VuMeter leftLevel={vu[0]} rightLevel={vu[1]} />

            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => setPlaying((p) => !p)}>
                {playing ? <Pause size={15} /> : <Play size={15} />}
                {playing ? '暂停试听' : '播放完整混音'}
              </button>
              <button
                className="btn"
                onClick={() => {
                  setPlaying(false);
                  setPlayProgress(0);
                }}
              >
                <Square size={14} />
              </button>
            </div>
          </div>

          {/* Active Job Card */}
          <div className="studio-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 14, fontWeight: 600 }}>任务引擎状态</span>
              <span
                style={{
                  fontSize: 11.5,
                  color:
                    activeJob?.status === 'running'
                      ? '#f5a623'
                      : activeJob?.status === 'completed'
                      ? 'var(--accent-emerald)'
                      : 'var(--text-secondary)',
                }}
              >
                {activeJob?.status === 'running'
                  ? '运行中'
                  : activeJob?.status === 'completed'
                  ? '已完成'
                  : activeJob?.status === 'cancelled'
                  ? '已取消'
                  : activeJob?.status === 'failed'
                  ? '失败'
                  : '空闲'}
              </span>
            </div>

            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              {activeJob?.message ?? '等待任务提交'}
            </div>

            <div style={{ height: 7, borderRadius: 99, background: 'rgba(255,255,255,0.07)', overflow: 'hidden' }}>
              <div
                style={{
                  width: `${activeJob?.progress ?? 0}%`,
                  height: '100%',
                  background: 'linear-gradient(90deg, #f5a623, #38bdf8)',
                  transition: 'width 0.25s ease',
                }}
              />
            </div>

            <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}>
              <span>进度 {activeJob?.progress ?? 0}%</span>
              <span>
                显存 {activeJob?.metrics?.gpu_memory_used_mb ?? 3240} MB · 耗时{' '}
                {activeJob?.metrics?.elapsed_sec ?? 0}s
              </span>
            </div>

            {activeJob?.status === 'running' && (
              <button className="btn" onClick={cancelActiveJob} style={{ color: '#fb7185', borderColor: 'rgba(251,113,133,0.35)' }}>
                取消当前推理任务
              </button>
            )}

            {showLogs && (
              <div
                className="studio-well mono"
                style={{
                  padding: 10,
                  maxHeight: 150,
                  overflowY: 'auto',
                  fontSize: 11,
                  lineHeight: 1.55,
                  color: '#93c5fd',
                }}
              >
                {logs.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
