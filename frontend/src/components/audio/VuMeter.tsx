import React from 'react';

export interface VuMeterProps {
  leftLevel: number; // 0..1
  rightLevel: number; // 0..1
  segments?: number;
}

export const VuMeter: React.FC<VuMeterProps> = ({
  leftLevel,
  rightLevel,
  segments = 16,
}) => {
  const renderChannel = (level: number, label: string) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)', width: 10 }}>
        {label}
      </span>
      <div style={{ display: 'flex', gap: 2.5, flex: 1 }}>
        {Array.from({ length: segments }).map((_, idx) => {
          const threshold = (idx + 1) / segments;
          const active = level >= threshold;
          let bg = '#34d399';
          if (threshold > 0.85) bg = '#fb7185';
          else if (threshold > 0.68) bg = '#f5a623';
          return (
            <span
              key={idx}
              style={{
                flex: 1,
                height: 7,
                borderRadius: 2,
                background: active ? bg : 'rgba(255,255,255,0.06)',
                boxShadow: active ? `0 0 6px ${bg}88` : 'none',
                transition: 'background 0.08s linear',
              }}
            />
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="studio-well" style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 5 }}>
      {renderChannel(leftLevel, '左')}
      {renderChannel(rightLevel, '右')}
    </div>
  );
};
