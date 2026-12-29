import React from 'react';

export interface NoiseGatePanelProps {
  enabled: boolean;
  probingMic: boolean;
  gateEnabled: boolean;
  gateThresholdDb: number;
  inputDb: number;
  gateOpen: boolean;
  onToggleProbe: () => void;
  onGateEnabledChange: (enabled: boolean) => void;
  onGateThresholdChange: (db: number) => void;
}

export const NoiseGatePanel: React.FC<NoiseGatePanelProps> = ({
  enabled,
  probingMic,
  gateEnabled,
  gateThresholdDb,
  inputDb,
  gateOpen,
  onToggleProbe,
  onGateEnabledChange,
  onGateThresholdChange,
}) => {
  const active = enabled || probingMic;

  return (
    <div
      className="studio-well"
      style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10, opacity: gateEnabled ? 1 : 0.6 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>输入阈值过滤（噪声门）</span>
          <span
            className="mono"
            style={{
              fontSize: 11,
              color: !active ? 'var(--text-muted)' : gateOpen || !gateEnabled ? '#34d399' : 'var(--text-muted)',
            }}
          >
            {!gateEnabled ? '直通' : !active ? '未检测' : gateOpen ? '● 语音通过' : '○ 静音已过滤'}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {!enabled && (
            <button
              type="button"
              className="btn"
              style={{ height: 24, fontSize: 11, padding: '0 8px' }}
              onClick={onToggleProbe}
            >
              {probingMic ? '停止检测' : '检测电平'}
            </button>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={gateEnabled}
              onChange={(e) => onGateEnabledChange(e.target.checked)}
            />
            启用过滤
          </label>
        </div>
      </div>

      <div
        style={{
          position: 'relative',
          height: 9,
          borderRadius: 4,
          background: '#0b0d12',
          border: '1px solid var(--border-subtle)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${active ? Math.max(0, Math.min(100, ((inputDb + 60) / 60) * 100)) : 0}%`,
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
          输入 {active ? `${inputDb.toFixed(1)} dB` : '-- dB'} · 门限 {gateThresholdDb} dB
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
        onChange={(e) => onGateThresholdChange(Number(e.target.value))}
        style={{ width: '100%' }}
      />
    </div>
  );
};
