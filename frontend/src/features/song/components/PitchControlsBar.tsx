import React from 'react';
import type { ConversionRequestPayload } from '@/types/api';
import { backingShift, hasPitchWarning, pitchLabel } from '../utils/pitch';

export interface PitchControlsBarProps {
  visible: boolean;
  rendered?: Partial<ConversionRequestPayload>;
  renderedPitch: number;
  backingPitch: number;
  backingOverride: number | null;
  backingLoading: boolean;
  onBackingOverrideChange: (shift: number | null) => void;
}

export const PitchControlsBar: React.FC<PitchControlsBarProps> = ({
  visible,
  rendered,
  renderedPitch,
  backingPitch,
  backingOverride,
  backingLoading,
  onBackingOverrideChange,
}) => {
  if (!visible) return null;

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 12 }}>
      <span>已生成的人声 · {rendered?.pitch_shift == null ? '无移调记录' : pitchLabel(renderedPitch)}</span>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        伴奏移调
        <select
          className="field-select"
          style={{ width: 'auto', minWidth: 140 }}
          value={backingOverride ?? 'auto'}
          onChange={(event) => {
            onBackingOverrideChange(event.target.value === 'auto' ? null : Number(event.target.value));
          }}
        >
          <option value="auto">自动 · {pitchLabel(backingShift(renderedPitch))}</option>
          {Array.from({ length: 25 }, (_, i) => i - 12).map((shift) => (
            <option key={shift} value={shift}>
              {pitchLabel(shift)}
            </option>
          ))}
        </select>
      </label>
      {backingLoading && <span role="status">正在准备伴奏…</span>}
      {hasPitchWarning(renderedPitch, backingPitch, rendered?.auto_f0_adjust) && (
        <span style={{ color: 'var(--accent-amber)' }}>人声与伴奏可能不同调，请合听确认</span>
      )}
    </div>
  );
};
