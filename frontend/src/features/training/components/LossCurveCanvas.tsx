import React, { useEffect, useRef } from 'react';
import type { TrainingLossPoint } from '@/types/api';

interface LossCurveCanvasProps {
  losses: TrainingLossPoint[];
  height?: number;
}

export const LossCurveCanvas: React.FC<LossCurveCanvasProps> = ({ losses, height = 180 }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(320, canvas.clientWidth || 520);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#0d1016';
    ctx.fillRect(0, 0, width, height);

    const padL = 48;
    const padR = 16;
    const padT = 16;
    const padB = 26;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    if (!losses.length) {
      ctx.fillStyle = '#6c7486';
      ctx.font = '12px sans-serif';
      ctx.fillText('启动训练后将实时绘制 Epoch Loss 收敛曲线', padL, height / 2);
      return;
    }

    const sorted = [...losses].sort((a, b) => a.epoch - b.epoch);
    const values = sorted.map((p) => p.loss);
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const span = Math.max(1e-4, rawMax - rawMin);
    const minVal = Math.max(0, rawMin - span * 0.12);
    const maxVal = rawMax + span * 0.12;
    const minEpoch = sorted[0].epoch;
    const maxEpoch = Math.max(minEpoch + 1, sorted[sorted.length - 1].epoch);

    const xOf = (epoch: number) => padL + ((epoch - minEpoch) / (maxEpoch - minEpoch)) * plotW;
    const yOf = (val: number) => padT + (1 - (val - minVal) / (maxVal - minVal)) * plotH;

    // Grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#8b94a7';
    ctx.font = '10px monospace';
    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(width - padR, y);
      ctx.stroke();
      const val = maxVal - ((maxVal - minVal) * i) / 4;
      ctx.fillText(val.toFixed(3), 6, y + 3);
    }

    // Area fill
    ctx.beginPath();
    sorted.forEach((pt, idx) => {
      const x = xOf(pt.epoch);
      const y = yOf(pt.loss);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    const lastX = xOf(sorted[sorted.length - 1].epoch);
    const firstX = xOf(sorted[0].epoch);
    ctx.lineTo(lastX, padT + plotH);
    ctx.lineTo(firstX, padT + plotH);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    grad.addColorStop(0, 'rgba(56, 189, 248, 0.28)');
    grad.addColorStop(1, 'rgba(56, 189, 248, 0.01)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Curve stroke
    ctx.beginPath();
    sorted.forEach((pt, idx) => {
      const x = xOf(pt.epoch);
      const y = yOf(pt.loss);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Points
    ctx.fillStyle = '#f5a623';
    for (const pt of sorted) {
      const x = xOf(pt.epoch);
      const y = yOf(pt.loss);
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // X-axis labels
    ctx.fillStyle = '#8b94a7';
    ctx.fillText(`E${minEpoch}`, padL, height - 8);
    const midEpoch = Math.round((minEpoch + maxEpoch) / 2);
    if (midEpoch > minEpoch && midEpoch < maxEpoch) {
      ctx.fillText(`E${midEpoch}`, xOf(midEpoch) - 10, height - 8);
    }
    ctx.fillText(`E${sorted[sorted.length - 1].epoch}`, Math.max(padL + 30, lastX - 18), height - 8);
  }, [height, losses]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: '100%',
        height,
        display: 'block',
        borderRadius: 8,
        border: '1px solid var(--border-subtle)',
      }}
    />
  );
};
