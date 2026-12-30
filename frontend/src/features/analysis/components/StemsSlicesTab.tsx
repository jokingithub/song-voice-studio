import React, { useState } from 'react';
import { Download, Layers, Pause, Play, Scissors } from 'lucide-react';
import { studioApi } from '@/api/client';
import type { SlicesRequest, SlicesResult, StemsMode, StemsResult } from '@/types/api';

const STEM_LABELS: Record<string, string> = {
  vocals: '人声 (Vocals)',
  drums: '鼓组 (Drums)',
  bass: '贝斯 (Bass)',
  other: '其他乐器 (Other)',
  lead: '主唱 (Lead)',
  backing: '和声 (Backing)',
};

export interface StemsSlicesTabProps {
  projectId: string;
  artifactId: string;
  busy: boolean;
  stemsResult: StemsResult | null;
  slicesResult: SlicesResult | null;
  playingId: string | null;
  onRunStems: (mode: StemsMode) => void;
  onRunSlices: (params: Omit<SlicesRequest, 'artifact_id'>) => void;
  onTogglePlay: (artifactId: string) => void;
}

export const StemsSlicesTab: React.FC<StemsSlicesTabProps> = ({
  projectId,
  artifactId,
  busy,
  stemsResult,
  slicesResult,
  playingId,
  onRunStems,
  onRunSlices,
  onTogglePlay,
}) => {
  const [mode, setMode] = useState<StemsMode>('band');
  const [thresholdDb, setThresholdDb] = useState(-40);
  const [minSilenceMs, setMinSilenceMs] = useState(300);
  const [minClipMs, setMinClipMs] = useState(250);
  const [paddingMs, setPaddingMs] = useState(50);
  const [maxClipMs, setMaxClipMs] = useState(30000);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 14 }}>
      {/* Stems */}
      <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>多轨分轨（乐器 / 主唱和声）</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
              所有输出分轨共用时间起点，可直接导入多轨时间线重新对齐
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!projectId || !artifactId || busy}
            onClick={() => onRunStems(mode)}
          >
            <Layers size={13} /> 开始分轨
          </button>
        </div>

        <div className="seg" style={{ width: '100%' }}>
          {(
            [
              ['band', '乐队四轨 (人声/鼓/贝斯/其他)'],
              ['vocals', '主唱与和声'],
              ['all', '全部分轨'],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              className={`seg-item ${mode === id ? 'active' : ''}`}
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => setMode(id)}
            >
              {lbl}
            </button>
          ))}
        </div>

        {stemsResult ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              分轨引擎：{stemsResult.engine} · 共 {stemsResult.stems.length} 轨
            </div>
            {stemsResult.stems.map((s) => (
              <div
                key={s.artifact_id}
                className="studio-well"
                style={{ padding: '8px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
              >
                <span style={{ fontSize: 12.5, fontWeight: 500 }}>{STEM_LABELS[s.name] ?? s.name}</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={playingId === s.artifact_id ? 'btn btn-accent' : 'btn'}
                    style={{ height: 25, fontSize: 11.5 }}
                    onClick={() => onTogglePlay(s.artifact_id)}
                  >
                    {playingId === s.artifact_id ? <Pause size={11} /> : <Play size={11} />}
                    {playingId === s.artifact_id ? '暂停' : '试听'}
                  </button>
                  <a
                    className="btn"
                    style={{ height: 25, fontSize: 11.5, textDecoration: 'none' }}
                    href={studioApi.artifactDownloadUrl(s.artifact_id)}
                    download={`${s.name}.wav`}
                  >
                    <Download size={11} /> 导出
                  </a>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '16px 0' }}>
            选择分轨模式后点击「开始分轨」，结果会保留在当前项目产物中。
          </div>
        )}
      </div>

      {/* Auto Slicing */}
      <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>静音检测与自动切片</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
              按响度阈值与静音时长自动裁切有效人声片段，可逐条试听导出
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!projectId || !artifactId || busy}
            onClick={() =>
              onRunSlices({
                threshold_db: thresholdDb,
                min_silence_ms: minSilenceMs,
                min_clip_ms: minClipMs,
                padding_ms: paddingMs,
                max_clip_ms: maxClipMs,
              })
            }
          >
            <Scissors size={13} /> 自动切片
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
          <div className="studio-well" style={{ padding: '7px 9px' }}>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>静音阈值 (dB)</div>
            <input
              type="number"
              className="field-input mono"
              style={{ height: 25, fontSize: 12, marginTop: 3 }}
              value={thresholdDb}
              onChange={(e) => setThresholdDb(Number(e.target.value))}
            />
          </div>
          <div className="studio-well" style={{ padding: '7px 9px' }}>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>最短静音 (ms)</div>
            <input
              type="number"
              min={50}
              className="field-input mono"
              style={{ height: 25, fontSize: 12, marginTop: 3 }}
              value={minSilenceMs}
              onChange={(e) => setMinSilenceMs(Number(e.target.value))}
            />
          </div>
          <div className="studio-well" style={{ padding: '7px 9px' }}>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>最短片段 (ms)</div>
            <input
              type="number"
              min={50}
              className="field-input mono"
              style={{ height: 25, fontSize: 12, marginTop: 3 }}
              value={minClipMs}
              onChange={(e) => setMinClipMs(Number(e.target.value))}
            />
          </div>
          <div className="studio-well" style={{ padding: '7px 9px' }}>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>边界留白 (ms)</div>
            <input
              type="number"
              min={0}
              className="field-input mono"
              style={{ height: 25, fontSize: 12, marginTop: 3 }}
              value={paddingMs}
              onChange={(e) => setPaddingMs(Number(e.target.value))}
            />
          </div>
          <div className="studio-well" style={{ padding: '7px 9px', gridColumn: 'span 2' }}>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>单段最大时长 (ms)</div>
            <input
              type="number"
              min={1000}
              className="field-input mono"
              style={{ height: 25, fontSize: 12, marginTop: 3 }}
              value={maxClipMs}
              onChange={(e) => setMaxClipMs(Number(e.target.value))}
            />
          </div>
        </div>

        {slicesResult ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 280, overflowY: 'auto' }}>
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              共切出 {slicesResult.slices.length} 个音频片段
            </div>
            {slicesResult.slices.map((sl, idx) => (
              <div
                key={sl.artifact_id}
                className="studio-well"
                style={{ padding: '7px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
              >
                <span className="mono" style={{ fontSize: 11.5 }}>
                  #{idx + 1} · {(sl.start_ms / 1000).toFixed(2)}s – {(sl.end_ms / 1000).toFixed(2)}s (
                  {((sl.end_ms - sl.start_ms) / 1000).toFixed(1)}s)
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={playingId === sl.artifact_id ? 'btn btn-accent' : 'btn'}
                    style={{ height: 24, fontSize: 11 }}
                    onClick={() => onTogglePlay(sl.artifact_id)}
                  >
                    {playingId === sl.artifact_id ? <Pause size={11} /> : <Play size={11} />}
                    {playingId === sl.artifact_id ? '暂停' : '试听'}
                  </button>
                  <a
                    className="btn"
                    style={{ height: 24, fontSize: 11, textDecoration: 'none' }}
                    href={studioApi.artifactDownloadUrl(sl.artifact_id)}
                    download={`slice_${idx + 1}.wav`}
                  >
                    <Download size={11} />
                  </a>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '16px 0' }}>
            调整静音检测参数后点击「自动切片」，切片可直接用于音色训练或时间线拼接。
          </div>
        )}
      </div>
    </div>
  );
};
