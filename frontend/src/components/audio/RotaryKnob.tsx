import React, { useRef } from 'react';

export interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  accent?: 'amber' | 'cyan' | 'violet';
  defaultValue?: number;
  disabled?: boolean;
  title?: string;
  formatValue?: (val: number) => string;
  onChange: (value: number) => void;
}

const ACCENT_HEX: Record<NonNullable<RotaryKnobProps['accent']>, string> = {
  amber: '#d99b43',
  cyan: '#61aed6',
  violet: '#9589c4',
};

/**
 * Tactile hardware-inspired rotary dial.
 * Supports vertical mouse drag, mouse wheel, and double-click reset.
 */
export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  accent = 'amber',
  defaultValue,
  disabled = false,
  title,
  formatValue,
  onChange,
}) => {
  const dragStartY = useRef<number | null>(null);
  const dragStartVal = useRef<number>(value);

  const clamped = Math.min(max, Math.max(min, value));
  const ratio = (clamped - min) / (max - min || 1);
  const angle = -135 + ratio * 270;

  const radius = 26;
  const cx = 34;
  const cy = 34;
  const circumference = 2 * Math.PI * radius;
  const arcLength = circumference * 0.75;
  const filledArc = arcLength * ratio;
  const color = ACCENT_HEX[accent];

  const quantize = (next: number) => {
    const snapped = Math.round((next - min) / step) * step + min;
    const fixed = Number(snapped.toFixed(4));
    return Math.min(max, Math.max(min, fixed));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartY.current = e.clientY;
    dragStartVal.current = value;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || dragStartY.current === null) return;
    const dy = dragStartY.current - e.clientY;
    const range = max - min;
    const next = quantize(dragStartVal.current + (dy / 140) * range);
    if (next !== value) onChange(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartY.current !== null) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      dragStartY.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    onChange(quantize(value + dir * step));
  };

  const display = formatValue ? formatValue(clamped) : `${clamped}${unit}`;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 6,
        userSelect: 'none',
        opacity: disabled ? 0.48 : 1,
      }}
    >
      <div
        role="slider"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clamped}
        aria-disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        onDoubleClick={() => !disabled && defaultValue !== undefined && onChange(defaultValue)}
        title={title ?? (disabled ? '当前不可调整' : '上下拖动微调，双击复位')}
        style={{
          position: 'relative',
          width: 68,
          height: 68,
          cursor: disabled ? 'not-allowed' : 'ns-resize',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        <svg width="68" height="68" viewBox="0 0 68 68">
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke="#23232b"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray={`${arcLength} ${circumference}`}
            transform={`rotate(135 ${cx} ${cy})`}
          />
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray={`${filledArc} ${circumference}`}
            transform={`rotate(135 ${cx} ${cy})`}
          />
        </svg>

        <div
          style={{
            position: 'absolute',
            width: 38,
            height: 38,
            borderRadius: '50%',
            background:
              'radial-gradient(circle at 35% 30%, #2c2c35 0%, #191920 62%, #111116 100%)',
            border: '1px solid #353540',
            boxShadow: 'var(--shadow-knob)',
            transform: `rotate(${angle}deg)`,
            display: 'flex',
            justifyContent: 'center',
            paddingTop: 5,
          }}
        >
          <span
            style={{
              width: 2,
              height: 9,
              borderRadius: 1,
              background: color,
            }}
          />
        </div>
      </div>

      <span className="mono" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
        {display}
      </span>
      <span style={{ fontSize: 11, color: 'var(--text-secondary)', textAlign: 'center' }}>
        {label}
      </span>
    </div>
  );
};
