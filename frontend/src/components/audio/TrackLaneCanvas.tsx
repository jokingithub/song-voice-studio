import React, { useEffect, useRef } from 'react';

export interface SnippetBand {
  startRatio: number;
  endRatio: number;
  ready: boolean;
}

export interface TrackLaneCanvasProps {
  peaks: number[] | null;
  color: string;
  progress: number;
  snippetBand?: SnippetBand | null;
  onScrub: (ratio: number) => void;
}

export const TrackLaneCanvas: React.FC<TrackLaneCanvasProps> = ({
  peaks,
  color,
  progress,
  snippetBand,
  onScrub,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 680;
    const h = cv.clientHeight || 48;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const mid = h / 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(w, mid);
    ctx.stroke();

    if (peaks && peaks.length > 0) {
      const step = w / peaks.length;
      const barW = Math.max(1.2, step * 0.56);
      for (let i = 0; i < peaks.length; i++) {
        const played = i / peaks.length <= progress;
        const bh = Math.max(2, peaks[i] * (h - 8));
        ctx.fillStyle = played ? color : `${color}45`;
        ctx.fillRect(i * step, mid - bh / 2, barW, bh);
      }
    } else {
      ctx.fillStyle = 'rgba(146,146,158,0.45)';
      ctx.font = '11px sans-serif';
      ctx.fillText('正在解码音频波形…', 12, mid + 4);
    }

    if (snippetBand) {
      const x1 = Math.max(0, Math.min(w, snippetBand.startRatio * w));
      const x2 = Math.max(x1 + 6, Math.min(w, snippetBand.endRatio * w));
      ctx.fillStyle = snippetBand.ready ? 'rgba(217,155,67,0.16)' : 'rgba(97,174,214,0.14)';
      ctx.fillRect(x1, 0, x2 - x1, h);
      ctx.fillStyle = snippetBand.ready ? '#d99b43' : '#61aed6';
      ctx.fillRect(x1, 0, 2, h);
      ctx.fillRect(x2 - 2, 0, 2, h);
    }

    const px = Math.round(progress * w) + 0.5;
    ctx.strokeStyle = '#ededf0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }, [peaks, color, progress, snippetBand]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: '100%', height: 48, display: 'block', cursor: 'crosshair' }}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        onScrub(ratio);
      }}
    />
  );
};
