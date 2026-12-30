import React from 'react';
import { TrackLaneCanvas, type SnippetBand } from '@/components/audio/TrackLaneCanvas';
import type { ActiveLane, TrackChannelState } from '../types';

export interface TrackLaneProps {
  lane: ActiveLane;
  channel: TrackChannelState;
  muted: boolean;
  peaks: number[] | null;
  progress: number;
  snippetBand?: SnippetBand | null;
  onToggleSolo: () => void;
  onToggleMute: () => void;
  onScrub: (ratio: number) => void;
}

export const TrackLane: React.FC<TrackLaneProps> = ({
  lane,
  channel,
  muted,
  peaks,
  progress,
  snippetBand,
  onToggleSolo,
  onToggleMute,
  onScrub,
}) => {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '176px 1fr',
        borderBottom: '1px solid var(--border-subtle)',
        opacity: muted ? 0.36 : 1,
      }}
    >
      <div
        style={{
          padding: '6px 10px',
          background: 'var(--bg-panel)',
          borderRight: '1px solid var(--border-subtle)',
          borderLeft: `2px solid ${lane.color}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 500 }}>{lane.title}</div>
          <div
            className="mono"
            style={{
              fontSize: 10,
              color: 'var(--text-muted)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: 96,
            }}
          >
            {lane.meta}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            onClick={onToggleSolo}
            style={{
              width: 22,
              height: 20,
              borderRadius: 4,
              border: '1px solid var(--border-medium)',
              background: channel.solo ? 'var(--accent-amber)' : 'var(--bg-well)',
              color: channel.solo ? '#0a0a0c' : 'var(--text-secondary)',
              fontSize: 10.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            S
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            style={{
              width: 22,
              height: 20,
              borderRadius: 4,
              border: '1px solid var(--border-medium)',
              background: channel.mute ? 'rgba(224,108,117,0.22)' : 'var(--bg-well)',
              color: channel.mute ? '#f0959c' : 'var(--text-secondary)',
              fontSize: 10.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            M
          </button>
        </div>
      </div>

      <TrackLaneCanvas
        peaks={peaks}
        color={lane.color}
        progress={progress}
        snippetBand={snippetBand}
        onScrub={onScrub}
      />
    </div>
  );
};
