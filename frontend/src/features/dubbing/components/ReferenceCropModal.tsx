import React from 'react';
import { encodeBufferToWav } from '@/audio/wavEncoder';
import type { ReferenceCropState } from '../types';

export interface ReferenceCropModalProps {
  cropState: ReferenceCropState | null;
  onChange: (next: ReferenceCropState) => void;
  onCancel: () => void;
  onConfirm: (trimmedFile: File) => void;
}

export const ReferenceCropModal: React.FC<ReferenceCropModalProps> = ({
  cropState,
  onChange,
  onCancel,
  onConfirm,
}) => {
  if (!cropState) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        background: 'rgba(6,6,8,0.78)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        style={{
          width: 'min(580px, 100%)',
          background: '#111317',
          border: '1px solid var(--border-medium)',
          borderRadius: 10,
          padding: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>裁剪参考音频（需 ≤ 30 秒）</div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
              {cropState.filename} · 总长 {cropState.buffer.duration.toFixed(1)}s · 已选{' '}
              {(cropState.endSec - cropState.startSec).toFixed(1)}s
            </div>
          </div>
          <button type="button" className="btn" onClick={onCancel}>
            ✕
          </button>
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
              onChange({ ...cropState, startSec: s, endSec: end });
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
              onChange({ ...cropState, startSec: s, endSec: end });
            }}
            style={{ width: '100%' }}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              const wav = encodeBufferToWav(
                cropState.buffer,
                cropState.startSec,
                cropState.endSec,
                cropState.filename,
              );
              onConfirm(wav);
            }}
          >
            确认裁剪并上传（{(cropState.endSec - cropState.startSec).toFixed(1)}s）
          </button>
        </div>
      </div>
    </div>
  );
};
