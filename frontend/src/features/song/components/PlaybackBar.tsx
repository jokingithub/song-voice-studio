import React from 'react';
import { Pause, Play, Repeat, SkipBack, Square, Volume2 } from 'lucide-react';
import { formatTimeSec } from '@/audio/audioMath';
import type { StepId } from '../types';

export interface PlaybackBarProps {
  title: string;
  hasLanes: boolean;
  audibleNames: string[];
  step: StepId;
  liveOptimize: boolean;
  playing: boolean;
  loopEnabled: boolean;
  playProgress: number;
  durationSec: number;
  masterVol: number;
  onSeekToStart: () => void;
  onTogglePlay: () => void;
  onStop: () => void;
  onToggleLoop: () => void;
  onScrub: (ratio: number) => void;
  onMasterVolChange: (vol: number) => void;
}

export const PlaybackBar: React.FC<PlaybackBarProps> = ({
  title,
  hasLanes,
  audibleNames,
  step,
  liveOptimize,
  playing,
  loopEnabled,
  playProgress,
  durationSec,
  masterVol,
  onSeekToStart,
  onTogglePlay,
  onStop,
  onToggleLoop,
  onScrub,
  onMasterVolChange,
}) => {
  return (
    <footer className="player-dock" aria-label="项目底部播放栏">
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title}
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {!hasLanes
            ? '等待导入原唱音频'
            : `监听中：${audibleNames.join(' + ') || '静音'}${step === 5 && liveOptimize ? ' · 实时优化中' : ''}`}
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, maxWidth: 620, width: '100%', margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ width: 26, height: 24, padding: 0 }}
            title="回到开头"
            onClick={onSeekToStart}
          >
            <SkipBack size={13} />
          </button>
          <button
            type="button"
            className={playing ? 'btn btn-accent' : 'btn btn-primary'}
            style={{ width: 32, height: 26, padding: 0 }}
            title="播放 / 暂停（空格）"
            onClick={onTogglePlay}
          >
            {playing ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ width: 26, height: 24, padding: 0 }}
            title="停止"
            onClick={onStop}
          >
            <Square size={11} />
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={{
              width: 26,
              height: 24,
              padding: 0,
              color: loopEnabled ? 'var(--accent-amber)' : undefined,
            }}
            title="循环播放（L）"
            onClick={onToggleLoop}
          >
            <Repeat size={13} />
          </button>
        </div>

        <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)', width: 46, textAlign: 'center' }}>
            {formatTimeSec(playProgress * durationSec, true)}
          </span>
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(playProgress * 1000)}
            onChange={(e) => onScrub(Number(e.target.value) / 1000)}
            style={{ flex: 1 }}
            aria-label="播放进度"
          />
          <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', width: 46, textAlign: 'center' }}>
            {formatTimeSec(durationSec, true)}
          </span>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
        <Volume2 size={14} color="var(--text-secondary)" />
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(masterVol * 100)}
          onChange={(e) => onMasterVolChange(Number(e.target.value) / 100)}
          style={{ width: 82 }}
          aria-label="监听音量"
        />
        <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', width: 32, textAlign: 'right' }}>
          {Math.round(masterVol * 100)}%
        </span>
      </div>
    </footer>
  );
};
