import React, { useEffect, useMemo, useRef } from 'react';

interface WaveformCanvasProps {
  seed?: number;
  progress: number; // 0..1
  color?: string;
  height?: number;
  playing?: boolean;
  peaks?: number[];
  onSeek?: (ratio: number) => void;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  seed = 1,
  progress,
  color = '#f5a623',
  height = 64,
  playing = false,
  peaks,
  onSeek,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const bars = useMemo(() => {
    if (peaks && peaks.length > 0) return peaks;
    const count = 112;
    const list: number[] = [];
    for (let i = 0; i < count; i++) {
      const x = i / count;
      const env = Math.sin(x * Math.PI);
      const wave =
        Math.abs(Math.sin(i * 0.41 + seed * 1.7)) * 0.55 +
        Math.abs(Math.cos(i * 0.93 + seed * 3.1)) * 0.35 +
        0.1;
      list.push(Math.max(0.08, Math.min(1, wave * (0.35 + env * 0.65))));
    }
    return list;
  }, [seed, peaks]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 480;
    canvas.width = width * dpr;
    canvas.height = height * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const midY = height / 2;
    const step = width / bars.length;
    const barW = Math.max(2, step * 0.58);

    // Center axis hairline
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    bars.forEach((amp, idx) => {
      const ratio = idx / bars.length;
      const played = ratio <= progress;
      const h = Math.max(4, amp * (height - 10));
      const x = idx * step;
      ctx.fillStyle = played ? color : 'rgba(154, 163, 184, 0.24)';
      ctx.beginPath();
      ctx.roundRect(x, midY - h / 2, barW, h, 2);
      ctx.fill();
    });

    // Playhead glow
    const headX = Math.max(1, Math.min(width - 1, progress * width));
    ctx.strokeStyle = playing ? '#ffffff' : color;
    ctx.lineWidth = 1.6;
    ctx.shadowColor = color;
    ctx.shadowBlur = playing ? 10 : 4;
    ctx.beginPath();
    ctx.moveTo(headX, 2);
    ctx.lineTo(headX, height - 2);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }, [bars, progress, color, height, playing]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onSeek) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio);
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      style={{
        width: '100%',
        height,
        display: 'block',
        cursor: onSeek ? 'pointer' : 'default',
      }}
    />
  );
};
