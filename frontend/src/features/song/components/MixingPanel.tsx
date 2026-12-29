import React from 'react';
import { Download } from 'lucide-react';
import { RotaryKnob } from '@/components/audio/RotaryKnob';
import type { Artifact, ConversionRequestPayload, MixPresetItem } from '@/types/api';
import { songApi } from '../api';
import type { BalanceMode, MixingFormState } from '../types';
import { PitchControlsBar } from './PitchControlsBar';

export interface MixingPanelProps {
  form: MixingFormState;
  mixPresets: MixPresetItem[];
  vocalsArtifact?: Artifact;
  convertedVocal?: Artifact;
  instrumentalArtifact?: Artifact;
  mixArtifact?: Artifact;
  rendered?: Partial<ConversionRequestPayload>;
  renderedPitch: number;
  backingPitch: number;
  backingOverride: number | null;
  backingLoading: boolean;
  matchOriginal: boolean;
  busy: boolean;
  onUpdateForm: (patch: Partial<MixingFormState>) => void;
  onApplyPreset: (preset: MixPresetItem) => void;
  onToggleLiveOptimize: (enabled: boolean) => void;
  onBalanceModeChange: (mode: BalanceMode) => void;
  onBackingOverrideChange: (shift: number | null) => void;
  onExportMix: () => void;
}

export const MixingPanel: React.FC<MixingPanelProps> = ({
  form,
  mixPresets,
  vocalsArtifact,
  convertedVocal,
  instrumentalArtifact,
  mixArtifact,
  rendered,
  renderedPitch,
  backingPitch,
  backingOverride,
  backingLoading,
  matchOriginal,
  busy,
  onUpdateForm,
  onApplyPreset,
  onToggleLiveOptimize,
  onBalanceModeChange,
  onBackingOverrideChange,
  onExportMix,
}) => {
  const mixMismatch =
    mixArtifact &&
    ((mixArtifact.filename || '').toLowerCase().endsWith('.mp3') ? 'mp3' : 'wav') !== form.outFormat;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>人声优化与混音导出</h2>
          <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
            监听时可实时调节音量与空间感，导出使用下方的混音设置
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="seg">
            <button
              type="button"
              className={`seg-item ${form.liveOptimize ? 'active' : ''}`}
              onClick={() => onToggleLiveOptimize(true)}
            >
              实时优化生效
            </button>
            <button
              type="button"
              className={`seg-item ${!form.liveOptimize ? 'active' : ''}`}
              onClick={() => onToggleLiveOptimize(false)}
            >
              原始直混对比
            </button>
          </div>
          <label
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)', cursor: 'pointer' }}
          >
            <input
              type="checkbox"
              checked={form.autoLoudness}
              onChange={(e) => onUpdateForm({ autoLoudness: e.target.checked })}
            />{' '}
            自动响度
          </label>
        </div>
      </div>

      <PitchControlsBar
        visible={Boolean(convertedVocal && instrumentalArtifact)}
        rendered={rendered}
        renderedPitch={renderedPitch}
        backingPitch={backingPitch}
        backingOverride={backingOverride}
        backingLoading={backingLoading}
        onBackingOverrideChange={onBackingOverrideChange}
      />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
        {mixPresets.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onApplyPreset(p)}
            style={{
              textAlign: 'left',
              padding: '9px 11px',
              borderRadius: 7,
              border: form.presetId === p.id ? '1px solid var(--accent-amber)' : '1px solid var(--border-medium)',
              background: form.presetId === p.id ? 'rgba(217,155,67,0.08)' : 'var(--bg-panel)',
              color: 'var(--text-primary)',
              cursor: 'pointer',
            }}
          >
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>{p.name}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>{p.description}</div>
          </button>
        ))}
      </div>

      <div className="studio-panel" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>人声融合精调</span>
          <div style={{ display: 'flex', gap: 14 }}>
            <label
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}
            >
              音量平衡
              <select
                className="field-select"
                style={{ width: 'auto' }}
                value={form.balanceMode === 'original' && !matchOriginal ? 'preset' : form.balanceMode}
                onChange={(event) => onBalanceModeChange(event.target.value as BalanceMode)}
              >
                {convertedVocal && vocalsArtifact && <option value="original">匹配原唱比例</option>}
                <option value="preset">按预设平衡</option>
                <option value="manual">手动调节</option>
              </select>
            </label>
            <label
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}
            >
              <input
                type="checkbox"
                checked={form.musicDucking}
                onChange={(e) => onUpdateForm({ musicDucking: e.target.checked })}
              />{' '}
              音乐自动退后
            </label>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
              <span>人声清晰度</span>
              <span className="mono">{Math.round(form.clarity * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={form.clarity}
              onChange={(e) => onUpdateForm({ clarity: Number(e.target.value) })}
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
              <span>自然空间感</span>
              <span className="mono">{Math.round(form.naturalness * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={form.naturalness}
              onChange={(e) => onUpdateForm({ naturalness: Number(e.target.value) })}
              style={{ width: '100%' }}
            />
          </div>
          <div style={{ opacity: form.musicDucking ? 1 : 0.45 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
              <span>伴奏退后深度</span>
              <span className="mono">{form.duckingDb.toFixed(1)} dB</span>
            </div>
            <input
              type="range"
              min={0}
              max={12}
              step={0.5}
              disabled={!form.musicDucking}
              value={form.duckingDb}
              onChange={(e) => onUpdateForm({ duckingDb: Number(e.target.value) })}
              style={{ width: '100%' }}
            />
          </div>
        </div>
      </div>

      <div
        className="studio-well"
        style={{ padding: '12px', display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}
      >
        <RotaryKnob
          label="人声增益"
          value={form.vocalDb}
          min={-24}
          max={24}
          step={0.5}
          unit=" dB"
          accent="amber"
          onChange={(vocalDb) => onUpdateForm({ vocalDb })}
        />
        <RotaryKnob
          label="伴奏增益"
          value={form.instDb}
          min={-24}
          max={24}
          step={0.5}
          unit=" dB"
          accent="cyan"
          onChange={(instDb) => onUpdateForm({ instDb })}
        />
        <RotaryKnob
          label="淡入时长"
          value={form.fadeInMs}
          min={0}
          max={5000}
          step={100}
          unit=" ms"
          accent="violet"
          onChange={(fadeInMs) => onUpdateForm({ fadeInMs })}
        />
        <RotaryKnob
          label="淡出时长"
          value={form.fadeOutMs}
          min={0}
          max={5000}
          step={100}
          unit=" ms"
          accent="cyan"
          onChange={(fadeOutMs) => onUpdateForm({ fadeOutMs })}
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: 10 }}>
        <div className="studio-panel" style={{ padding: 10 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>输出格式</div>
          <div className="seg" style={{ width: '100%' }}>
            {(
              [
                ['wav', 'WAV 无损母带'],
                ['mp3', 'MP3'],
              ] as const
            ).map(([f, lbl]) => (
              <button
                key={f}
                type="button"
                className={`seg-item ${form.outFormat === f ? 'active' : ''}`}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => onUpdateForm({ outFormat: f })}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="studio-panel" style={{ padding: 10 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>输出采样率</div>
          <div className="seg" style={{ width: '100%' }}>
            {([22050, 44100, 48000] as const).map((sr) => (
              <button
                key={sr}
                type="button"
                className={`seg-item mono ${form.outSampleRate === sr ? 'active' : ''}`}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => onUpdateForm({ outSampleRate: sr })}
              >
                {(sr / 1000).toFixed(sr === 22050 ? 2 : 1)} kHz
              </button>
            ))}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginTop: 'auto', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {mixArtifact && (
            <a
              className="btn"
              href={songApi.artifactDownloadUrl(mixArtifact.id)}
              download={mixArtifact.filename}
            >
              <Download size={13} /> 下载上次成品（{mixArtifact.filename}）
            </a>
          )}
          {mixMismatch && (
            <span style={{ fontSize: 11.5, color: 'var(--accent-amber)' }}>
              已改选 {form.outFormat.toUpperCase()}，点击右侧按钮重新导出
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!instrumentalArtifact || (!convertedVocal && !vocalsArtifact) || busy}
          onClick={onExportMix}
        >
          <Download size={13} /> 混音并导出 {form.outFormat.toUpperCase()}（
          {(form.outSampleRate / 1000).toFixed(form.outSampleRate === 22050 ? 2 : 1)} kHz）
        </button>
      </div>
    </div>
  );
};
