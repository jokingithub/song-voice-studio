import React from 'react';
import { Check, Cpu, RefreshCw, RotateCcw, Sparkles } from 'lucide-react';
import type { GpuInfo, RealtimeTuneResult } from '@/types/api';

interface AutoTunePanelProps {
  gpu: GpuInfo | null;
  blockTime: number;
  bufferMs: number;
  droppedBlocks: number;
  latencyMs: number | null;
  inferMs: number;
  sessionEnabled: boolean;
  tuningBusy: boolean;
  recommendation: RealtimeTuneResult | null;
  canRestorePrevious: boolean;
  onBufferMsChange: (ms: number) => void;
  onRefreshHardware: () => void;
  onRunAutoTune: () => void;
  onApplyRecommendation: () => void;
  onRestorePrevious: () => void;
}

export const AutoTunePanel: React.FC<AutoTunePanelProps> = ({
  gpu,
  blockTime,
  bufferMs,
  droppedBlocks,
  latencyMs,
  inferMs,
  sessionEnabled,
  tuningBusy,
  recommendation,
  canRestorePrevious,
  onBufferMsChange,
  onRefreshHardware,
  onRunAutoTune,
  onApplyRecommendation,
  onRestorePrevious,
}) => {
  return (
    <div className="studio-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 14 }}>
          <Cpu size={15} color="#34d399" /> 硬件监控与自动调优
        </span>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 28, fontSize: 11.5 }}
            onClick={onRefreshHardware}
          >
            <RefreshCw size={12} /> 刷新硬件
          </button>
          <button
            type="button"
            className="btn btn-accent"
            style={{ height: 28, fontSize: 11.5 }}
            disabled={tuningBusy}
            onClick={onRunAutoTune}
          >
            <Sparkles size={12} /> {tuningBusy ? '分析中…' : '自动调优分析'}
          </button>
        </div>
      </div>

      <div className="kv-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <div className="kv-box">
          <div className="kv-k">GPU 负载</div>
          <div className="kv-v mono" style={{ color: '#38bdf8' }}>
            {gpu?.utilization_pct != null ? `${Math.round(gpu.utilization_pct)}%` : '--'}
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {gpu?.name || '未检测到 GPU'}
          </div>
        </div>
        <div className="kv-box">
          <div className="kv-k">当前分块 / 缓冲</div>
          <div className="kv-v mono">
            {blockTime} / {bufferMs} ms
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
            推理 {sessionEnabled ? `${inferMs}ms` : '--'} · 延迟 {latencyMs != null ? `${latencyMs}ms` : '--'}
          </div>
        </div>
        <div className="kv-box">
          <div className="kv-k">丢块 / 显存</div>
          <div className="kv-v mono" style={{ color: droppedBlocks > 0 ? '#fb7185' : '#34d399' }}>
            {droppedBlocks} 块
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
            {gpu?.vram_used_mb != null && gpu?.vram_total_mb != null
              ? `${Math.round(gpu.vram_used_mb)} / ${Math.round(gpu.vram_total_mb)} MB`
              : '--'}
          </div>
        </div>
      </div>

      <label className="studio-well" style={{ padding: 10, fontSize: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
        <span>输出播放缓冲 (Buffer)</span>
        <input
          type="range"
          min={15}
          max={250}
          step={5}
          value={bufferMs}
          style={{ flex: 1 }}
          onChange={(e) => onBufferMsChange(Number(e.target.value))}
        />
        <span className="mono" style={{ width: 52, textAlign: 'right' }}>{bufferMs} ms</span>
      </label>

      {recommendation && (
        <div
          className="studio-well"
          style={{
            padding: 12,
            borderColor: 'rgba(52,211,153,0.45)',
            background: 'rgba(52,211,153,0.06)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: '#6ee7b7' }}>
              推荐参数：分块 <span className="mono">{recommendation.block_ms} ms</span> · 缓冲{' '}
              <span className="mono">{recommendation.buffer_ms} ms</span>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={onApplyRecommendation}
              >
                <Check size={12} /> 应用推荐
              </button>
              {canRestorePrevious && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ height: 26, fontSize: 11.5 }}
                  onClick={onRestorePrevious}
                >
                  <RotateCcw size={12} /> 恢复原设置
                </button>
              )}
            </div>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{recommendation.reason}</div>
        </div>
      )}
    </div>
  );
};
