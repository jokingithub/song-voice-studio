import React from 'react';
import { ArrowRight, Download } from 'lucide-react';
import { formatTimeSec } from '@/audio/audioMath';
import type { Artifact, ConversionRequestPayload } from '@/types/api';
import { songApi } from '../api';
import type { AbMode } from '../types';
import { PitchControlsBar } from './PitchControlsBar';

export interface ComparisonPanelProps {
  abMode: AbMode;
  audibleNames: string[];
  convertedVocal?: Artifact;
  hasInstrumental: boolean;
  durationSec: number;
  rendered?: Partial<ConversionRequestPayload>;
  renderedPitch: number;
  backingPitch: number;
  backingOverride: number | null;
  backingLoading: boolean;
  onSelectAbMode: (mode: AbMode) => void;
  onBackingOverrideChange: (shift: number | null) => void;
  onBackToConversion: () => void;
  onNextStep: () => void;
  localEditSlot?: React.ReactNode;
}

export const ComparisonPanel: React.FC<ComparisonPanelProps> = ({
  abMode,
  audibleNames,
  convertedVocal,
  hasInstrumental,
  durationSec,
  rendered,
  renderedPitch,
  backingPitch,
  backingOverride,
  backingLoading,
  onSelectAbMode,
  onBackingOverrideChange,
  onBackToConversion,
  onNextStep,
  localEditSlot,
}) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>人声 A/B 盲听对比</h2>
          <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
            切换下方监听源会自动独奏对应真实音轨，按空格键即可实时播放对比
          </p>
        </div>
        <div className="seg">
          {(
            [
              ['source', '原唱'],
              ['original', 'A · 原始人声'],
              ['converted', 'B · 变声人声'],
              ['mix_preview', '人声 + 伴奏'],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              className={`seg-item ${abMode === id ? 'active' : ''}`}
              disabled={id === 'mix_preview' && backingLoading}
              onClick={() => onSelectAbMode(id)}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <PitchControlsBar
        visible={Boolean(convertedVocal && hasInstrumental)}
        rendered={rendered}
        renderedPitch={renderedPitch}
        backingPitch={backingPitch}
        backingOverride={backingOverride}
        backingLoading={backingLoading}
        onBackingOverrideChange={onBackingOverrideChange}
      />

      <div className="kv-grid">
        <div className="kv-box">
          <div className="kv-k">当前监听</div>
          <div className="kv-v">{audibleNames.join(' + ') || '静音'}</div>
        </div>
        <div className="kv-box">
          <div className="kv-k">变声产物</div>
          <div className="kv-v mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {convertedVocal?.filename ?? '--'}
          </div>
        </div>
        <div className="kv-box">
          <div className="kv-k">采样率</div>
          <div className="kv-v mono">
            {convertedVocal?.sample_rate ? `${(convertedVocal.sample_rate / 1000).toFixed(1)} kHz` : '--'}
          </div>
        </div>
        <div className="kv-box">
          <div className="kv-k">音频时长</div>
          <div className="kv-v mono">{durationSec ? formatTimeSec(durationSec) : '--'}</div>
        </div>
      </div>

      {localEditSlot}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn" onClick={onBackToConversion}>
            返回调整参数
          </button>
          {convertedVocal && (
            <a
              className="btn"
              href={songApi.artifactDownloadUrl(convertedVocal.id)}
              download={convertedVocal.filename}
            >
              <Download size={13} /> 下载变声干声
            </a>
          )}
        </div>
        <button type="button" className="btn btn-primary" onClick={onNextStep}>
          下一步：混音导出 <ArrowRight size={13} />
        </button>
      </div>
    </div>
  );
};
