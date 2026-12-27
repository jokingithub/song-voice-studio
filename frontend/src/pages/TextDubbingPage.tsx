import React, { useEffect, useRef, useState } from 'react';
import { Download, Pause, Play, Trash2, UploadCloud } from 'lucide-react';
import { studioApi } from '@/api/client';
import type { Artifact, ReferenceVaultItem, TtsCapabilities } from '@/types/api';

type TtsMode = 'zero_shot' | 'cross_lingual' | 'instruct';

interface TtsTakeItem {
  id: string;
  filename: string;
  mode: TtsMode;
  text: string;
  speed: number;
  downloadUrl: string;
  createdAt: string;
}

const QUICK_INSTRUCTIONS: Array<[string, string]> = [
  ['温柔旁白', '用温柔沉稳的旁白腔缓慢朗读'],
  ['轻快笑意', '用轻快热情、带一点笑意的语气朗读'],
  ['磁性播音', '用低沉磁性的播音腔清晰朗读'],
  ['贴近耳语', '用贴近麦克风的轻声耳语感觉朗读'],
];

function encodeBufferToWav(buffer: AudioBuffer, startSec: number, endSec: number, origName: string): File {
  const sr = buffer.sampleRate;
  const chCount = Math.min(2, buffer.numberOfChannels);
  const sFrame = Math.max(0, Math.min(buffer.length - 1, Math.floor(startSec * sr)));
  const maxEnd = Math.min(buffer.length, sFrame + Math.floor(29.8 * sr));
  const eFrame = Math.max(sFrame + 1, Math.min(maxEnd, Math.floor(endSec * sr)));
  const len = eFrame - sFrame;
  const dataSize = len * chCount * 2;
  const ab = new ArrayBuffer(44 + dataSize);
  const v = new DataView(ab);
  const ws = (off: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); v.setUint32(4, 36 + dataSize, true); ws(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, chCount, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * chCount * 2, true);
  v.setUint16(32, chCount * 2, true); v.setUint16(34, 16, true);
  ws(36, 'data'); v.setUint32(40, dataSize, true);
  const chs = Array.from({ length: chCount }, (_, c) => buffer.getChannelData(c));
  let off = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < chCount; c++) {
      const sample = Math.max(-1, Math.min(1, chs[c][sFrame + i] || 0));
      v.setInt16(off, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      off += 2;
    }
  }
  const base = origName.replace(/\.[^.]+$/, '');
  return new File([ab], `${base}_trim.wav`, { type: 'audio/wav' });
}

export const TextDubbingPage: React.FC = () => {
  const [caps, setCaps] = useState<TtsCapabilities | null>(null);
  const [vaultRefs, setVaultRefs] = useState<ReferenceVaultItem[]>([]);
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
  const [cropState, setCropState] = useState<{ buffer: AudioBuffer; filename: string; startSec: number; endSec: number } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    void studioApi.getTtsCapabilities().then(setCaps).catch(() => setCaps(null));
    void studioApi
      .listReferenceVault()
      .then((items) => setVaultRefs(items.filter((i) => !i.duration_ms || i.duration_ms <= 30000)))
      .catch(() => setVaultRefs([]));
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const ensureProject = async (): Promise<string> => {
    if (projectId) return projectId;
    const proj = await studioApi.createProject(
      `文本配音 · ${text.trim().slice(0, 14) || '语音合成'}`,
      'text_dubbing'
    );
    setProjectId(proj.id);
    return proj.id;
  };

  const handleUploadReference = async (file?: File) => {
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
      const art = await studioApi.uploadReference(pid, file);
      setPromptArtifact(art);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '参考音频上传失败');
    }
  };

  const handleReuseVault = async (item: ReferenceVaultItem) => {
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
  };

  const togglePlayTake = (take: TtsTakeItem) => {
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
  };

  const handleSynthesize = async () => {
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
      const job = await studioApi.startTts(pid, {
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

      let finished = job;
      while (finished.status === 'queued' || finished.status === 'running') {
        await new Promise((r) => setTimeout(r, 700));
        finished = await studioApi.getJob(job.id);
        setProgress(finished.progress);
        setStatusMsg(finished.message || '正在合成语音…');
      }
      if (finished.status !== 'completed') {
        throw new Error(finished.error_message || finished.message || '语音合成失败');
      }

      const artId = String(finished.metrics?.tts_artifact_id ?? '');
      if (!artId) throw new Error('后端未返回 tts_artifact_id');
      const take: TtsTakeItem = {
        id: artId,
        filename: `cosyvoice_${artId.slice(0, 8)}.wav`,
        mode,
        text: text.trim(),
        speed,
        downloadUrl: studioApi.artifactDownloadUrl(artId),
        createdAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      };
      setTakes((prev) => [take, ...prev]);
      setProgress(100);
      setStatusMsg('24.0 kHz · 单声道 WAV · 合成完成');
      togglePlayTake(take);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '语音合成失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 96px)', border: '1px solid var(--border-subtle)', borderRadius: 10, overflow: 'hidden', background: '#0c0d10' }}>
      {/* Clean 42px Studio Sub-Toolbar */}
      <div style={{ height: 42, padding: '0 16px', borderBottom: '1px solid var(--border-subtle)', background: '#111317', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>文本配音</span>
          <span style={{ color: 'var(--text-muted)' }}>/</span>
          <span className="mono" style={{ fontSize: 11, color: caps?.available ? '#34d399' : 'var(--text-muted)' }}>
            {caps?.available ? `● ${caps.model_id} · ${(caps.sample_rate ?? 24000) / 1000} kHz` : '检测模型中'}
          </span>
        </div>

        <div className="studio-well" style={{ display: 'inline-flex', padding: 3, gap: 3 }}>
          {(
            [
              ['zero_shot', '零样本克隆'],
              ['cross_lingual', '跨语种朗读'],
              ['instruct', '指令控制'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              className="btn"
              onClick={() => setMode(id)}
              style={{
                height: 26,
                padding: '0 10px',
                fontSize: 12,
                border: 'none',
                background: mode === id ? '#22252e' : 'transparent',
                color: mode === id ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px' }}>
        {/* Left Editorial Script Canvas */}
        <section style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {errorMsg && (
            <div style={{ padding: '8px 20px', borderBottom: '1px solid rgba(251,113,133,0.3)', background: 'rgba(251,113,133,0.08)', color: '#fecdd3', fontSize: 12 }}>
              {errorMsg}
            </div>
          )}

          {mode === 'zero_shot' && (
            <div style={{ padding: '10px 20px', borderBottom: '1px solid var(--border-subtle)', background: 'rgba(17,19,23,0.6)', display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>参考原文</span>
              <input
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                placeholder="填写右侧参考干声里实际说出的文字"
                style={{ flex: 1, height: 30, padding: '0 10px', borderRadius: 6, background: '#16191f', color: 'var(--text-primary)', border: '1px solid var(--border-subtle)', fontSize: 12.5 }}
              />
            </div>
          )}

          {mode === 'instruct' && (
            <div style={{ padding: '10px 20px', borderBottom: '1px solid var(--border-subtle)', background: 'rgba(17,19,23,0.6)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>语气指令</span>
                <input
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  placeholder="例如：用温柔沉稳的旁白腔缓慢朗读"
                  style={{ flex: 1, height: 30, padding: '0 10px', borderRadius: 6, background: '#16191f', color: 'var(--text-primary)', border: '1px solid var(--border-subtle)', fontSize: 12.5 }}
                />
              </div>
              <div style={{ display: 'flex', gap: 6, paddingLeft: 58, flexWrap: 'wrap' }}>
                {QUICK_INSTRUCTIONS.map(([tag, ins]) => (
                  <button key={tag} className="btn" style={{ height: 22, padding: '0 8px', fontSize: 11 }} onClick={() => setInstruction(ins)}>
                    {tag}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '16px 24px 12px', minHeight: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>配音台词 · {text.length} / 10000</span>
              <button className="btn" style={{ height: 22, fontSize: 11, padding: '0 8px' }} onClick={() => setText('')}>
                清空
              </button>
            </div>
            <textarea
              maxLength={10000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="在此输入需要朗读或配音的文本内容..."
              style={{ flex: 1, width: '100%', border: 'none', background: 'transparent', color: 'var(--text-primary)', fontFamily: 'inherit', fontSize: 15, lineHeight: 1.8, resize: 'none', outline: 'none' }}
            />
          </div>

          <div style={{ padding: '12px 24px', borderTop: '1px solid var(--border-subtle)', background: '#111317', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              {promptArtifact ? `参考音色：${promptArtifact.filename} · ${statusMsg}` : '请在右侧选择或上传参考干声'}
            </span>
            <button className="btn btn-primary" disabled={busy} onClick={() => void handleSynthesize()}>
              <Play size={14} /> {busy ? `正在合成 (${progress}%)` : '合成配音'}
            </button>
          </div>
        </section>

        {/* Right 320px Precision Inspector Rail */}
        <aside style={{ borderLeft: '1px solid var(--border-subtle)', background: '#111317', display: 'flex', flexDirection: 'column', overflowY: 'auto' }}>
          <div style={{ padding: 14, borderBottom: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, color: 'var(--text-muted)' }}>
              <span>目标参考音色</span>
              <button className="btn" style={{ height: 24, fontSize: 11, padding: '0 8px' }} onClick={() => fileInputRef.current?.click()}>
                <UploadCloud size={12} /> 上传
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  void handleUploadReference(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>

            <div className="studio-well" style={{ padding: '9px 11px', fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderLeft: promptArtifact ? '2.5px solid #e59a3c' : undefined }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {promptArtifact ? promptArtifact.filename : '未选择参考干声（≤30秒）'}
              </span>
              {promptArtifact && (
                <button className="btn" style={{ height: 22, padding: '0 5px' }} onClick={() => setPromptArtifact(null)}>
                  <Trash2 size={12} />
                </button>
              )}
            </div>

            {vaultRefs.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 110, overflowY: 'auto' }}>
                {vaultRefs.slice(0, 6).map((item) => (
                  <button
                    key={item.artifact_id}
                    className="btn"
                    style={{ justifyContent: 'space-between', height: 26, fontSize: 11.5, border: 'none', background: promptArtifact?.filename === item.filename ? '#1d2028' : 'transparent' }}
                    onClick={() => void handleReuseVault(item)}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.filename}</span>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {item.duration_ms ? `${(item.duration_ms / 1000).toFixed(1)}s` : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div style={{ padding: 14, borderBottom: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>合成参数</span>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 6 }}>
                <span style={{ color: 'var(--text-secondary)' }}>朗读语速</span>
                <span className="mono">{speed.toFixed(2)}×</span>
              </div>
              <input type="range" min={0.5} max={2.0} step={0.05} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} style={{ width: '100%' }} />
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>随机种子（选填）</div>
              <input
                type="number"
                min={0}
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                placeholder="留空随机"
                className="mono"
                style={{ width: '100%', height: 28, padding: '0 8px', borderRadius: 6, background: '#16191f', color: 'var(--text-primary)', border: '1px solid var(--border-subtle)', fontSize: 11.5 }}
              />
            </div>
            <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)' }}>
              <span>FP16 显卡加速</span>
              <input type="checkbox" checked={fp16} onChange={(e) => setFp16(e.target.checked)} />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)' }}>
              <span>文本正则前端</span>
              <input type="checkbox" checked={textFrontend} onChange={(e) => setTextFrontend(e.target.checked)} />
            </label>
          </div>

          <div style={{ padding: 14, flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>成片记录（{takes.length}）</span>
            {takes.length === 0 ? (
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>合成完成后会按序号保留每个版本。</div>
            ) : (
              takes.map((take, idx) => (
                <div key={take.id} className="studio-well" style={{ padding: '8px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      #{String(takes.length - idx).padStart(2, '0')} · {take.speed.toFixed(2)}× · {take.createdAt}
                    </div>
                    <div style={{ fontSize: 12, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{take.text}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button className="btn" style={{ height: 24, padding: '0 7px' }} onClick={() => togglePlayTake(take)}>
                      {playingId === take.id ? <Pause size={12} /> : <Play size={12} />}
                    </button>
                    <a className="btn" style={{ height: 24, padding: '0 6px', textDecoration: 'none' }} href={take.downloadUrl} download={take.filename}>
                      <Download size={12} />
                    </a>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>

      {cropState && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(6,6,8,0.78)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ width: 'min(580px, 100%)', background: '#111317', border: '1px solid var(--border-medium)', borderRadius: 10, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>裁剪参考音频（需 ≤ 30 秒）</div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                  {cropState.filename} · 总长 {cropState.buffer.duration.toFixed(1)}s · 已选 {(cropState.endSec - cropState.startSec).toFixed(1)}s
                </div>
              </div>
              <button className="btn" onClick={() => setCropState(null)}>✕</button>
            </div>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 6 }}>
                <span>起点</span>
                <span className="mono">{cropState.startSec.toFixed(1)}s</span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0, cropState.buffer.duration - 1)}
                step={0.1}
                value={cropState.startSec}
                onChange={(e) => {
                  const s = Number(e.target.value);
                  const end = Math.min(cropState.buffer.duration, Math.max(s + 1, Math.min(cropState.endSec, s + 29.5)));
                  setCropState({ ...cropState, startSec: s, endSec: end });
                }}
                style={{ width: '100%' }}
              />
            </div>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 6 }}>
                <span>终点</span>
                <span className="mono">{cropState.endSec.toFixed(1)}s</span>
              </div>
              <input
                type="range"
                min={1}
                max={cropState.buffer.duration}
                step={0.1}
                value={cropState.endSec}
                onChange={(e) => {
                  const end = Number(e.target.value);
                  const s = Math.max(0, Math.min(end - 1, Math.max(cropState.startSec, end - 29.5)));
                  setCropState({ ...cropState, startSec: s, endSec: end });
                }}
                style={{ width: '100%' }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn" onClick={() => setCropState(null)}>取消</button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  const wav = encodeBufferToWav(cropState.buffer, cropState.startSec, cropState.endSec, cropState.filename);
                  setCropState(null);
                  void handleUploadReference(wav);
                }}
              >
                确认裁剪并上传（{(cropState.endSec - cropState.startSec).toFixed(1)}s）
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
