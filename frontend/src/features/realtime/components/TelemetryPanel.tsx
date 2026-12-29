import React from 'react';
import { Headphones, Mic } from 'lucide-react';
import { VuMeter } from '@/components/audio/VuMeter';

export interface TelemetryPanelProps {
  monitor: boolean;
  starting: boolean;
  startingElapsedSec: number;
  enabled: boolean;
  latencyMs: number | null;
  inferMs: number;
  overloaded: boolean;
  vu: [number, number];
  statusText: string;
  onMonitorChange: (monitor: boolean) => void;
}

export const TelemetryPanel: React.FC<TelemetryPanelProps> = ({
  monitor,
  starting,
  startingElapsedSec,
  enabled,
  latencyMs,
  inferMs,
  overloaded,
  vu,
  statusText,
  onMonitorChange,
}) => {
  return (
    <div className="studio-panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
          <Mic size={16} color="#f5a623" /> 实时遥测仪表
        </span>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
          <Headphones size={14} />
          <input type="checkbox" checked={monitor} onChange={(e) => onMonitorChange(e.target.checked)} />
          耳机耳返监听
        </label>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div className="studio-well" style={{ padding: 14 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>端到端实时延迟</div>
          <div
            className="mono"
            style={{
              fontSize: 24,
              fontWeight: 700,
              color: starting ? 'var(--accent-amber)' : '#38bdf8',
              marginTop: 4,
            }}
          >
            {starting ? `${startingElapsedSec}s` : enabled && latencyMs !== null ? `${latencyMs} ms` : '-- ms'}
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
  );
};
