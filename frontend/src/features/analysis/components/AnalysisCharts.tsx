import React, { useEffect, useRef } from 'react';
import type { PitchPoint, SpectrogramData, SpectrumPoint } from '@/types/api';

function setupCanvas(cv: HTMLCanvasElement, defaultW: number, defaultH: number) {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || defaultW;
  const h = cv.clientHeight || defaultH;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

export const PitchCurveCanvas: React.FC<{ points: PitchPoint[]; minHz: number | null; maxHz: number | null }> = ({
  points,
  minHz,
  maxHz,
}) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const setup = setupCanvas(cv, 640, 150);
    if (!setup) return;
    const { ctx, w, h } = setup;

    ctx.fillStyle = '#0d0f14';
    ctx.fillRect(0, 0, w, h);

    // Grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (h / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const voiced = points.filter((p) => p.hz !== null && p.hz > 0);
    if (points.length === 0 || voiced.length === 0) {
      ctx.fillStyle = 'rgba(146,146,158,0.7)';
      ctx.font = '12px sans-serif';
      ctx.fillText('当前选段无有效基频（静音或纯噪声段）', 14, h / 2);
      return;
    }

    const tMin = points[0].time_ms;
    const tMax = Math.max(tMin + 1, points[points.length - 1].time_ms);
    const fMin = Math.max(40, (minHz ?? Math.min(...voiced.map((v) => v.hz!))) * 0.85);
    const fMax = Math.max(fMin + 50, (maxHz ?? Math.max(...voiced.map((v) => v.hz!))) * 1.12);

    ctx.strokeStyle = '#d99b43';
    ctx.lineWidth = 2;
    let penDown = false;
    ctx.beginPath();
    for (const pt of points) {
      if (pt.hz === null || pt.hz <= 0) {
        penDown = false;
        continue;
      }
      const x = ((pt.time_ms - tMin) / (tMax - tMin)) * (w - 16) + 8;
      const yRatio = (pt.hz - fMin) / (fMax - fMin);
      const y = h - 14 - yRatio * (h - 28);
      if (!penDown) {
        ctx.moveTo(x, y);
        penDown = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();

    ctx.fillStyle = 'rgba(200,200,212,0.75)';
    ctx.font = '10px monospace';
    ctx.fillText(`${Math.round(fMax)} Hz`, 8, 13);
    ctx.fillText(`${Math.round(fMin)} Hz`, 8, h - 5);
  }, [points, minHz, maxHz]);

  return <canvas ref={ref} style={{ width: '100%', height: 150, display: 'block', borderRadius: 6 }} />;
};

export const SpectrumCanvas: React.FC<{ points: SpectrumPoint[] }> = ({ points }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const setup = setupCanvas(cv, 420, 140);
    if (!setup) return;
    const { ctx, w, h } = setup;

    ctx.fillStyle = '#0d0f14';
    ctx.fillRect(0, 0, w, h);

    if (points.length === 0) {
      ctx.fillStyle = 'rgba(146,146,158,0.7)';
      ctx.font = '12px sans-serif';
      ctx.fillText('暂无频谱数据', 14, h / 2);
      return;
    }

    const dbMin = -90;
    const dbMax = 0;
    const step = w / points.length;
    ctx.fillStyle = 'rgba(97, 174, 214, 0.72)';
    for (let i = 0; i < points.length; i++) {
      const norm = Math.max(0, Math.min(1, (points[i].db - dbMin) / (dbMax - dbMin)));
      const bh = norm * (h - 20);
      ctx.fillRect(i * step, h - 10 - bh, Math.max(1.5, step * 0.75), bh);
    }

    ctx.fillStyle = 'rgba(200,200,212,0.7)';
    ctx.font = '10px monospace';
    ctx.fillText(`${Math.round(points[0].hz)} Hz`, 6, h - 2);
    ctx.fillText(`${Math.round(points[points.length - 1].hz)} Hz`, w - 58, h - 2);
  }, [points]);

  return <canvas ref={ref} style={{ width: '100%', height: 140, display: 'block', borderRadius: 6 }} />;
};

export const SpectrogramCanvas: React.FC<{ data: SpectrogramData }> = ({ data }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const setup = setupCanvas(cv, 420, 140);
    if (!setup) return;
    const { ctx, w, h } = setup;

    ctx.fillStyle = '#0d0f14';
    ctx.fillRect(0, 0, w, h);

    const rows = data.db.length;
    const cols = rows > 0 ? data.db[0].length : 0;
    if (rows === 0 || cols === 0) {
      ctx.fillStyle = 'rgba(146,146,158,0.7)';
      ctx.font = '12px sans-serif';
      ctx.fillText('暂无声谱图数据', 14, h / 2);
      return;
    }

    const cellW = w / cols;
    const cellH = h / rows;
    for (let r = 0; r < rows; r++) {
      const row = data.db[r];
      const y = h - (r + 1) * cellH;
      for (let c = 0; c < cols; c++) {
        const norm = Math.max(0, Math.min(1, (row[c] + 85) / 85));
        const red = Math.round(Math.min(255, norm * 280));
        const green = Math.round(Math.max(0, (norm - 0.25) * 230));
        const blue = Math.round(40 + (1 - Math.abs(norm - 0.45) * 2) * 140);
        ctx.fillStyle = `rgb(${red},${green},${Math.max(18, blue)})`;
        ctx.fillRect(c * cellW, y, Math.ceil(cellW), Math.ceil(cellH));
      }
    }
  }, [data]);

  return <canvas ref={ref} style={{ width: '100%', height: 140, display: 'block', borderRadius: 6 }} />;
};
