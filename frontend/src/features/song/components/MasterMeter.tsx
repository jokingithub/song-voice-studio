import React from 'react';
import { VuMeter } from '@/components/audio/VuMeter';

export interface MasterMeterProps {
  vu: [number, number];
  vocalDb: number;
  instDb: number;
  busyAction: string | null;
  jobMsg: string;
  jobProgress: number;
  onVocalDbChange: (db: number) => void;
  onInstDbChange: (db: number) => void;
}

export const MasterMeter: React.FC<MasterMeterProps> = ({
  vu,
  vocalDb,
  instDb,
  busyAction,
  jobMsg,
  jobProgress,
  onVocalDbChange,
  onInstDbChange,
}) => {
  return (
    <aside
      style={{
        borderLeft: '1px solid var(--border-subtle)',
        background: 'var(--bg-canvas)',
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)' }}>
        <span>主输出电平</span>
        <span className="mono" style={{ color: 'var(--text-muted)' }}>实时监听</span>
      </div>
      <VuMeter leftLevel={vu[0]} rightLevel={vu[1]} />
      <div className="studio-panel" style={{ padding: 11, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-secondary)', marginBottom: 4 }}>
            <span>人声平衡</span>
            <span className="mono">{vocalDb > 0 ? `+${vocalDb.toFixed(1)}` : vocalDb.toFixed(1)} dB</span>
          </div>
          <input
            type="range"
            min={-24}
            max={24}
            step={0.5}
            value={vocalDb}
            onChange={(e) => onVocalDbChange(Number(e.target.value))}
            style={{ width: '100%' }}
          />
        </div>
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-secondary)', marginBottom: 4 }}>
            <span>伴奏平衡</span>
            <span className="mono">{instDb > 0 ? `+${instDb.toFixed(1)}` : instDb.toFixed(1)} dB</span>
          </div>
          <input
            type="range"
            min={-24}
            max={24}
            step={0.5}
            value={instDb}
            onChange={(e) => onInstDbChange(Number(e.target.value))}
            style={{ width: '100%' }}
          />
        </div>
      </div>

      <div className="studio-panel" style={{ padding: 11, marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 7 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
          <span style={{ color: 'var(--text-secondary)' }}>推理引擎状态</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span className={`status-dot ${busyAction ? '' : 'green'}`} />
            {busyAction ? '运行中' : '就绪'}
          </span>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{jobMsg}</div>
        <div className="hair-bar">
          <div
            className="hair-bar-fill"
            style={{
              width: `${busyAction ? jobProgress : 100}%`,
              background: busyAction ? 'var(--accent-amber)' : 'var(--text-primary)',
            }}
          />
        </div>
      </div>
    </aside>
  );
};
