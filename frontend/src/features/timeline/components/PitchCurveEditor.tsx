import React, { useEffect, useRef } from 'react';
import type { PitchPoint, TuningCurvePoint } from '@/types/api';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToNoteName(midi: number): string {
  const rounded = Math.round(midi);
  const note = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${note}${octave}`;
}

export interface PitchCurveEditorProps {
  clipDurationMs: number;
  clipStartMs: number;
  detectedPitch: PitchPoint[];
  curve: TuningCurvePoint[];
  onChangeCurve: (next: TuningCurvePoint[]) => void;
}

export const PitchCurveEditor: React.FC<PitchCurveEditorProps> = ({
  clipDurationMs,
  clipStartMs,
  detectedPitch,
  curve,
  onChangeCurve,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const durationMs = Math.max(100, clipDurationMs);

  const detectedMidis = detectedPitch
    .map((p) => p.midi)
    .filter((m): m is number => m !== null && Number.isFinite(m));
  const curveMidis = curve.map((c) => c.midi);
  const allMidis = [...detectedMidis, ...curveMidis];
  const minMidi = allMidis.length > 0 ? Math.floor(Math.min(...allMidis) - 4) : 48;
  const maxMidi = allMidis.length > 0 ? Math.ceil(Math.max(...allMidis) + 4) : 76;
  const midiSpan = Math.max(12, maxMidi - minMidi);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 620;
    const h = cv.clientHeight || 168;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d0f14';
    ctx.fillRect(0, 0, w, h);

    // Semitone grid
    for (let m = minMidi; m <= maxMidi; m += 2) {
      const y = h - 12 - ((m - minMidi) / midiSpan) * (h - 24);
      ctx.strokeStyle = m % 12 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.04)';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      if (m % 4 === 0) {
        ctx.fillStyle = 'rgba(155,155,170,0.6)';
        ctx.font = '9.5px monospace';
        ctx.fillText(midiToNoteName(m), 4, y - 2);
      }
    }

    // Detected pitch curve (cyan)
    if (detectedPitch.length > 0) {
      ctx.strokeStyle = '#61aed6';
      ctx.lineWidth = 1.6;
      let pen = false;
      ctx.beginPath();
      for (const pt of detectedPitch) {
        if (pt.midi === null) {
          pen = false;
          continue;
        }
        const relMs = pt.time_ms - clipStartMs;
        if (relMs < 0 || relMs > durationMs) continue;
        const x = (relMs / durationMs) * (w - 40) + 34;
        const y = h - 12 - ((pt.midi - minMidi) / midiSpan) * (h - 24);
        if (!pen) {
          ctx.moveTo(x, y);
          pen = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }

    // User target pitch curve (amber)
    const sorted = [...curve].sort((a, b) => a.time_ms - b.time_ms);
    if (sorted.length > 0) {
      ctx.strokeStyle = '#d99b43';
      ctx.lineWidth = 2;
      ctx.beginPath();
      sorted.forEach((pt, idx) => {
        const x = (pt.time_ms / durationMs) * (w - 40) + 34;
        const y = h - 12 - ((pt.midi - minMidi) / midiSpan) * (h - 24);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      for (const pt of sorted) {
        const x = (pt.time_ms / durationMs) * (w - 40) + 34;
        const y = h - 12 - ((pt.midi - minMidi) / midiSpan) * (h - 24);
        ctx.fillStyle = '#d99b43';
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [clipStartMs, curve, detectedPitch, durationMs, maxMidi, midiSpan, minMidi]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const tRatio = Math.max(0, Math.min(1, (x - 34) / Math.max(1, rect.width - 40)));
    const mRatio = Math.max(0, Math.min(1, (rect.height - 12 - y) / Math.max(1, rect.height - 24)));
    const timeMs = Math.round(tRatio * durationMs);
    const midi = Number((minMidi + mRatio * midiSpan).toFixed(2));

    // Replace nearby node within 4% width, else insert
    const thresholdMs = Math.max(80, durationMs * 0.04);
    const next = curve.filter((p) => Math.abs(p.time_ms - timeMs) > thresholdMs);
    next.push({ time_ms: timeMs, midi });
    next.sort((a, b) => a.time_ms - b.time_ms);
    onChangeCurve(next);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--text-muted)' }}>
        <span>点击画布添加或微调目标音高节点（蓝线：原始音准 · 橙线：目标修音曲线）</span>
        {curve.length > 0 && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 20, fontSize: 10.5, padding: '0 6px' }}
            onClick={() => onChangeCurve([])}
          >
            清空曲线 ({curve.length})
          </button>
        )}
      </div>
      <canvas
        ref={canvasRef}
        onClick={handleCanvasClick}
        style={{ width: '100%', height: 168, display: 'block', borderRadius: 6, cursor: 'crosshair' }}
      />
    </div>
  );
};
