import React, { useEffect, useState } from 'react';
import { Activity, ArrowRight, Sparkles } from 'lucide-react';
import type { AnalysisResult, Artifact } from '@/types/api';
import { PitchCurveCanvas, SpectrogramCanvas, SpectrumCanvas } from './AnalysisCharts';

export interface AnalysisTabProps {
  projectId: string;
  artifactId: string;
  artifacts: Artifact[];
  busy: boolean;
  result: AnalysisResult | null;
  onRunAnalysis: (params: { start_ms: number; end_ms: number | null; compare_artifact_id: string | null }) => void;
  onApplyToWorkbench: (result: AnalysisResult) => void;
  onApplyToTimeline: (result: AnalysisResult) => void;
}

function fmtNum(val: number | null | undefined, unit = '', digits = 1): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '--';
  return `${val.toFixed(digits)}${unit}`;
}

export const AnalysisTab: React.FC<AnalysisTabProps> = ({
  projectId,
  artifactId,
  artifacts,
  busy,
  result,
  onRunAnalysis,
  onApplyToWorkbench,
  onApplyToTimeline,
}) => {
  const [startSec, setStartSec] = useState('0');
  const [endSec, setEndSec] = useState('');
  const [compareArtifactId, setCompareArtifactId] = useState('');

  useEffect(() => {
    setCompareArtifactId((cur) => (cur === artifactId ? '' : cur));
  }, [artifactId]);

  const handleRun = () => {
    const startMs = Math.max(0, Math.round((Number(startSec) || 0) * 1000));
    const parsedEnd = endSec.trim() !== '' ? Math.round(Number(endSec) * 1000) : null;
    onRunAnalysis({
      start_ms: startMs,
      end_ms: parsedEnd && parsedEnd > startMs ? parsedEnd : null,
      compare_artifact_id: compareArtifactId || null,
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>声音分析、音色对比与参数建议</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
              提取 F0 基频、音域、频谱、声谱图、LUFS 响度与信噪比；可选第二段音轨计算相似度与质量评分
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!projectId || !artifactId || busy}
            onClick={handleRun}
          >
            <Activity size={13} /> 开始分析
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '0.7fr 0.7fr 1.6fr', gap: 10 }}>
          <div className="studio-well" style={{ padding: '8px 10px' }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>选段起点（秒）</div>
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
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>选段终点（秒，留空全段）</div>
            <input
              type="number"
              min={0}
              step={0.5}
              className="field-input mono"
              style={{ height: 26, fontSize: 12 }}
              placeholder="全长"
              value={endSec}
              onChange={(e) => setEndSec(e.target.value)}
            />
          </div>
          <div className="studio-well" style={{ padding: '8px 10px' }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>对比参考音轨（选填，用于音色相似度评估）</div>
            <select
              className="field-select"
              style={{ height: 26, fontSize: 12 }}
              value={compareArtifactId}
              onChange={(e) => setCompareArtifactId(e.target.value)}
            >
              <option value="">不对比（仅单轨质量与音域分析）</option>
              {artifacts
                .filter((a) => a.id !== artifactId)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    [{a.kind}] {a.filename}
                  </option>
                ))}
            </select>
          </div>
        </div>
      </div>

      {!result && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
          <div className="studio-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>F0 基频曲线与常用音域</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              每 10ms 估算一次基频轨迹，自动统计最低/最高音高、P10–P90 常用音域与有效人声占比。
            </div>
          </div>
          <div className="studio-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>频谱分布、声谱图与响度指标</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              展示平均频谱与声谱图热力分布，并计算 BS.1770 LUFS 响度、峰值、动态范围、底噪与信噪比。
            </div>
          </div>
          <div className="studio-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>音色相似度与一键参数建议</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              选择对比参考轨可计算音色相似度与综合录音评分，并将推荐移调、Index Rate、Protect 一键带入工作台或时间线。
            </div>
          </div>
        </div>
      )}

      {result && (
        <>
          <div className="kv-grid">
            <div className="kv-box">
              <div className="kv-k">综合录音评分</div>
              <div
                className="kv-v mono"
                style={{ color: result.score >= 75 ? 'var(--accent-emerald)' : result.score >= 50 ? 'var(--accent-amber)' : '#f0959c' }}
              >
                {Math.round(result.score)} / 100
              </div>
            </div>
            <div className="kv-box">
              <div className="kv-k">常用音域 (Hz)</div>
              <div className="kv-v mono">
                {result.range_hz && result.range_hz[0] && result.range_hz[1]
                  ? `${Math.round(result.range_hz[0])}–${Math.round(result.range_hz[1])}`
                  : '--'}
              </div>
            </div>
            <div className="kv-box">
              <div className="kv-k">最低 / 最高基频</div>
              <div className="kv-v mono">
                {fmtNum(result.min_hz, 'Hz', 0)} / {fmtNum(result.max_hz, 'Hz', 0)}
              </div>
            </div>
            <div className="kv-box">
              <div className="kv-k">响度 LUFS / 峰值</div>
              <div className="kv-v mono">
                {fmtNum(result.lufs, ' LUFS')} · {fmtNum(result.peak_db, ' dB')}
              </div>
            </div>
            <div className="kv-box">
              <div className="kv-k">动态 / 底噪 / SNR</div>
              <div className="kv-v mono">
                {fmtNum(result.dynamic_db, 'dB')} / {fmtNum(result.noise_db, 'dB')} / {fmtNum(result.snr_db, 'dB')}
              </div>
            </div>
            <div className="kv-box">
              <div className="kv-k">有效人声占比</div>
              <div className="kv-v mono">{Math.round((result.voiced_ratio ?? 0) * 100)}%</div>
            </div>
            <div className="kv-box">
              <div className="kv-k">明亮度 / 厚度 / 气声</div>
              <div className="kv-v mono">
                {Math.round(result.brightness * 100)}% · {Math.round(result.thickness * 100)}% ·{' '}
                {Math.round(result.breathiness * 100)}%
              </div>
            </div>
            <div className="kv-box">
              <div className="kv-k">双轨音色相似度</div>
              <div className="kv-v mono" style={{ color: 'var(--accent-cyan)' }}>
                {result.similarity !== null && result.similarity !== undefined
                  ? `${Math.round(result.similarity * 100)}%`
                  : '未选对比轨'}
              </div>
            </div>
          </div>

          <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>基频 F0 轨迹（静音段断开表示无有效基频）</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {(result.start_ms / 1000).toFixed(1)}s – {(result.end_ms / 1000).toFixed(1)}s · {result.pitch.length} 帧
              </span>
            </div>
            <PitchCurveCanvas points={result.pitch} minHz={result.min_hz} maxHz={result.max_hz} />

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 4 }}>
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>平均频谱分布</div>
                <SpectrumCanvas points={result.spectrum} />
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>声谱图热力分布</div>
                <SpectrogramCanvas data={result.spectrogram} />
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1.1fr 1fr', gap: 12 }}>
            <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>评分依据与素材诊断</div>
              {result.reasons.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--accent-emerald)' }}>录音质量均衡，适合直接用于变声或参考音色。</div>
              ) : (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
                  {result.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                <Sparkles size={14} color="var(--accent-amber)" /> 推荐变声参数
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                <div className="studio-well" style={{ padding: 9 }}>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>建议移调</div>
                  <div className="mono" style={{ fontSize: 14, fontWeight: 600, marginTop: 2 }}>
                    {result.suggestions.pitch_shift > 0 ? `+${result.suggestions.pitch_shift}` : result.suggestions.pitch_shift} 半音
                  </div>
                </div>
                <div className="studio-well" style={{ padding: 9 }}>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Index Rate</div>
                  <div className="mono" style={{ fontSize: 14, fontWeight: 600, marginTop: 2 }}>
                    {result.suggestions.index_rate.toFixed(2)}
                  </div>
                </div>
                <div className="studio-well" style={{ padding: 9 }}>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Protect</div>
                  <div className="mono" style={{ fontSize: 14, fontWeight: 600, marginTop: 2 }}>
                    {result.suggestions.protect.toFixed(2)}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 'auto', flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-primary" onClick={() => onApplyToWorkbench(result)}>
                  带入工作台试听 <ArrowRight size={12} />
                </button>
                <button type="button" className="btn" onClick={() => onApplyToTimeline(result)}>
                  前往多轨修音 <ArrowRight size={12} />
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
