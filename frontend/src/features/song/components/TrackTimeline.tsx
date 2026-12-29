import React from 'react';
import type { SnippetBand } from '@/components/audio/TrackLaneCanvas';
import type { ActiveLane, TrackKey, TrackStateMap } from '../types';
import { TrackLane } from './TrackLane';

export interface TrackTimelineProps {
  activeLanes: ActiveLane[];
  tracks: TrackStateMap;
  anySolo: boolean;
  peaksMap: Partial<Record<TrackKey, number[]>>;
  playProgress: number;
  snippetBand?: SnippetBand | null;
  onToggleSolo: (key: TrackKey) => void;
  onToggleMute: (key: TrackKey) => void;
  onScrub: (ratio: number) => void;
}

export const TrackTimeline: React.FC<TrackTimelineProps> = ({
  activeLanes,
  tracks,
  anySolo,
  peaksMap,
  playProgress,
  snippetBand,
  onToggleSolo,
  onToggleMute,
  onScrub,
}) => {
  return (
    <section style={{ borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-well)', flexShrink: 0 }}>
      {activeLanes.length === 0 ? (
        <div style={{ height: 56, display: 'grid', placeItems: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
          尚未导入音频 — 在下方拖入原唱歌曲后，将在此按阶段动态生成多轨波形
        </div>
      ) : (
        activeLanes.map((lane) => {
          const channel = tracks[lane.key];
          const muted = anySolo ? !channel.solo : channel.mute;
          return (
            <TrackLane
              key={lane.key}
              lane={lane}
              channel={channel}
              muted={muted}
              peaks={peaksMap[lane.key] ?? null}
              progress={playProgress}
              snippetBand={snippetBand}
              onToggleSolo={() => onToggleSolo(lane.key)}
              onToggleMute={() => onToggleMute(lane.key)}
              onScrub={onScrub}
            />
          );
        })
      )}
    </section>
  );
};
