import React from 'react';
import { Pause, Play } from 'lucide-react';
import { formatTimeSec } from '@/audio/audioMath';
import type { SnippetLengthSec, SnippetState } from '../types';

export interface PreviewPanelProps {
  startMs: number;
  endMs: number;
  snipLenSec: SnippetLengthSec;
  currentSnippet: SnippetState | null;
  snipPlaying: string;
  canPreview: boolean;
  onSelectLength: (len: SnippetLengthSec) => void;
  onPlaySnippet: (artifactId: string) => void;
  onGeneratePreview: () => void;
}

export const PreviewPanel: React.FC<PreviewPanelProps> = ({
  startMs,
  endMs,
  snipLenSec,
  currentSnippet,
  snipPlaying,
  canPreview,
  onSelectLength,
  onPlaySnippet,
  onGeneratePreview,
}) => {
  return (
    <div
      className="studio-panel"
      style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600 }}>片段快速试听</span>
        <span className="chip mono">
          {formatTimeSec(startMs / 1000)} – {formatTimeSec(endMs / 1000)}
        </span>
        <div className="seg">
          {([5, 10, 15] as const).map((s) => (
            <button
              key={s}
              type="button"
              className={`seg-item mono ${snipLenSec === s ? 'active' : ''}`}
              style={{ height: 20, padding: '0 7px', fontSize: 11 }}
              onClick={() => onSelectLength(s)}
            >
              {s}秒
            </button>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 6 }}>
        {currentSnippet &&
          (
            [
              [currentSnippet.dry, '变声干声'],
              [currentSnippet.mixed, '带伴奏试听'],
            ] as const
          ).map(
            ([id, label]) =>
              id && (
                <button
                  key={id}
                  type="button"
                  className="btn"
                  style={{ height: 26, fontSize: 12 }}
                  onClick={() => onPlaySnippet(id)}
                >
                  {snipPlaying === id ? <Pause size={12} /> : <Play size={12} />}
                  {snipPlaying === id ? '暂停' : label}
                </button>
              ),
          )}
        <button
          type="button"
          className="btn"
          style={{ height: 26, fontSize: 12 }}
          disabled={!canPreview}
          onClick={onGeneratePreview}
        >
          生成试听片段（{snipLenSec}秒）
        </button>
      </div>
    </div>
  );
};
