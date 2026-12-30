import React, { useState } from 'react';
import { Download, Pause, Play, Wand2 } from 'lucide-react';
import { studioApi } from '@/api/client';
import type { RestorationRequest, RestorationResult } from '@/types/api';

export interface RestorationTabProps {
  projectId: string;
  artifactId: string;
  busy: boolean;
  result: RestorationResult | null;
  playingId: string | null;
  onRunRestoration: (payload: Omit<RestorationRequest, 'artifact_id'>) => void;
  onTogglePlay: (artifactId: string) => void;
}

export const RestorationTab: React.FC<RestorationTabProps> = ({
  projectId,
  artifactId,
  busy,
  result,
  playingId,
  onRunRestoration,
  onTogglePlay,
}) => {
  const [denoise, setDenoise] = useState(true);
  const [dereverb, setDereverb] = useState(false);
  const [humHz, setHumHz] = useState<0 | 50 | 60>(0);
  const [deess, setDeess] = useState(false);
  const [deplosive, setDeplosive] = useState(false);
  const [enhance, setEnhance] = useState(false);
  const [enableLufs, setEnableLufs] = useState(false);
  const [targetLufs, setTargetLufs] = useState(-16);
  const [superResolution, setSuperResolution] = useState(false);
  const [startSec, setStartSec] = useState('0');
  const [endSec, setEndSec] = useState('');

  const handleRun = () => {
    const startMs = Math.max(0, Math.round((Number(startSec) || 0) * 1000));
    const parsedEnd = endSec.trim() !== '' ? Math.round(Number(endSec) * 1000) : null;
    onRunRestoration({
      start_ms: startMs,
      end_ms: parsedEnd && parsedEnd > startMs ? parsedEnd : null,
      denoise,
      dereverb,
      hum_hz: humHz,
      deess,
      deplosive,
      enhance,
      target_lufs: enableLufs ? targetLufs : null,
      super_resolution: superResolution,
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>AI 音频修复与响度标准化</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
              可逐项旁路控制每个修复模块，完成后支持原始音频与等响度修复版直接 A/B 对比并复用
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!projectId || !artifactId || busy}
            onClick={handleRun}
          >
            <Wand2 size={13} /> 执行音频修复
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
          {(
            [
              ['智能降噪', denoise, setDenoise],
              ['去混响 (DeReverb)', dereverb, setDereverb],
              ['齿音抑制 (De-Ess)', deess, setDeess],
              ['爆破音抑制 (De-Plosive)', deplosive, setDeplosive],
              ['人声清晰增强', enhance, setEnhance],
              ['音频超分辨率', superResolution, setSuperResolution],
            ] as const
          ).map(([label, checked, setter]) => (
            <label
              key={label}
              className="studio-well"
              style={{
                padding: '9px 11px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              <span>{label}</span>
              <input type="checkbox" checked={checked} onChange={(e) => setter(e.target.checked)} />
            </label>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr 0.7fr 0.7fr', gap: 10 }}>
          <div className="studio-well" style={{ padding: '8px 10px' }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>去电流声（工频滤波）</div>
            <select
              className="field-select"
              style={{ height: 26, fontSize: 12 }}
              value={humHz}
              onChange={(e) => setHumHz(Number(e.target.value) as 0 | 50 | 60)}
            >
              <option value={0}>关闭（旁路）</option>
              <option value={50}>50 Hz（中国/欧洲）</option>
              <option value={60}>60 Hz（北美/日本）</option>
            </select>
          </div>

          <div className="studio-well" style={{ padding: '8px 10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input type="checkbox" checked={enableLufs} onChange={(e) => setEnableLufs(e.target.checked)} />
                <span>响度标准化</span>
              </label>
              <span className="mono">{enableLufs ? `${targetLufs} LUFS` : '旁路'}</span>
            </div>
            <input
              type="range"
              min={-36}
              max={-8}
              step={1}
              disabled={!enableLufs}
              value={targetLufs}
              onChange={(e) => setTargetLufs(Number(e.target.value))}
              style={{ width: '100%' }}
            />
          </div>

          <div className="studio-well" style={{ padding: '8px 10px' }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>起点（秒）</div>
            <input
              type="number"
              min={0}
              step={0.5}
              className="field-input mono"
              style={{ height: 26, fontSize: 12 }}
              value={startSec}
              onChange={(e) => setStartSec(e.target.value)}
            />
          </div>

          <div className="studio-well" style={{ padding: '8px 10px' }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>终点（秒）</div>
            <input
              type="number"
              min={0}
              step={0.5}
              placeholder="全长"
              className="field-input mono"
              style={{ height: 26, fontSize: 12 }}
              value={endSec}
              onChange={(e) => setEndSec(e.target.value)}
            />
          </div>
        </div>
      </div>

      {result && (
        <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>修复结果 · 等响度 A/B 试听对比</span>
            <span className="chip mono">
              输入 {result.input_lufs != null ? `${result.input_lufs.toFixed(1)} LUFS` : '--'} → 输出{' '}
              {result.output_lufs != null ? `${result.output_lufs.toFixed(1)} LUFS` : '--'}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
            {(
              [
                ['A · 原始音频（旁路）', result.original_artifact_id, '用于对比修复前底噪与质感'],
                ['B · 等响度修复对比版', result.matched_artifact_id, '已匹配原始响度，排除音量偏差'],
                ['修复成品（可复用/导出）', result.processed_artifact_id, '完整处理输出，已登记到项目产物'],
              ] as const
            ).map(([title, id, desc]) => (
              <div key={id} className="studio-well" style={{ padding: 11, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>{title}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{desc}</div>
                <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                  <button
                    type="button"
                    className={playingId === id ? 'btn btn-accent' : 'btn btn-primary'}
                    style={{ height: 26, fontSize: 11.5, flex: 1 }}
                    onClick={() => onTogglePlay(id)}
                  >
                    {playingId === id ? <Pause size={12} /> : <Play size={12} />}
                    {playingId === id ? '暂停' : '试听'}
                  </button>
                  <a
                    className="btn"
                    style={{ height: 26, fontSize: 11.5, textDecoration: 'none' }}
                    href={studioApi.artifactDownloadUrl(id)}
                    download
                  >
                    <Download size={12} />
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
