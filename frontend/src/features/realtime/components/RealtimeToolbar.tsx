import React from 'react';
import { Power, Radio, Square } from 'lucide-react';
import type { RealtimeEngine } from '../types';

export interface RealtimeToolbarProps {
  engine: RealtimeEngine;
  enabled: boolean;
  starting: boolean;
  startingElapsedSec: number;
  statusText: string;
  onSelectEngine: (engine: RealtimeEngine) => void;
  onStart: () => void;
  onStop: () => void;
}

export const RealtimeToolbar: React.FC<RealtimeToolbarProps> = ({
  engine,
  enabled,
  starting,
  startingElapsedSec,
  statusText,
  onSelectEngine,
  onStart,
  onStop,
}) => {
  return (
    <div className="sub-toolbar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>实时变声</span>
        <span className="slash-sep">/</span>
        <span
          className="mono"
          style={{
            fontSize: 11,
            color: enabled ? 'var(--accent-emerald)' : starting ? 'var(--accent-amber)' : 'var(--text-muted)',
          }}
        >
          {starting ? (
            <span
              className="spin-ring"
              style={{ width: 10, height: 10, verticalAlign: -1, marginRight: 6, color: 'var(--accent-amber)' }}
            />
          ) : (
            <Radio size={12} style={{ verticalAlign: -2, marginRight: 5 }} />
          )}
          {starting ? `正在加载实时模型 (${startingElapsedSec}s)…` : statusText}
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div className="seg">
          <button
            type="button"
            className={`seg-item ${engine === 'seedvc' ? 'active' : ''}`}
            disabled={enabled || starting}
            onClick={() => onSelectEngine('seedvc')}
          >
            Seed-VC 实时
          </button>
          <button
            type="button"
            className={`seg-item ${engine === 'rvc' ? 'active' : ''}`}
            disabled={enabled || starting}
            onClick={() => onSelectEngine('rvc')}
          >
            RVC 实时
          </button>
        </div>

        {starting ? (
          <>
            <button
              type="button"
              className="btn"
              disabled
              style={{
                height: 28,
                padding: '0 12px',
                borderColor: 'rgba(217,155,67,0.45)',
                color: 'var(--accent-amber)',
              }}
            >
              <span className="spin-ring" style={{ width: 11, height: 11, color: 'var(--accent-amber)' }} />
              模型加载中 ({startingElapsedSec}s)
            </button>
            <button
              type="button"
              className="btn btn-danger-soft"
              onClick={onStop}
              style={{ height: 28, padding: '0 10px' }}
            >
              <Square size={11} /> 取消
            </button>
          </>
        ) : (
          <button
            type="button"
            className={enabled ? 'btn btn-danger' : 'btn btn-primary'}
            onClick={enabled ? onStop : onStart}
            style={{ height: 28, padding: '0 14px' }}
          >
            <Power size={13} />
            {enabled ? '停止实时变声' : '启动实时变声'}
          </button>
        )}
      </div>
    </div>
  );
};
