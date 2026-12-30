import React, { useRef } from 'react';
import { Trash2, Upload } from 'lucide-react';
import { RotaryKnob } from '@/components/audio/RotaryKnob';
import type { Artifact, ModelItem, ReferenceVaultItem } from '@/types/api';
import type { ConversionFormState } from '../types';

export interface SeedVcControlsProps {
  form: ConversionFormState;
  seedModels: ModelItem[];
  referenceArtifact?: Artifact;
  projectReferences?: Artifact[];
  vaultRefs: ReferenceVaultItem[];
  pitchEnabled: boolean;
  autoF0Active: boolean;
  onUpdateForm: (patch: Partial<ConversionFormState>) => void;
  onUploadRef: (file?: File) => void;
  onClearRef: () => void;
  onSelectProjectRef?: (art: Artifact) => void;
  onReuseVaultRef: (item: ReferenceVaultItem) => void;
}

export const SeedVcControls: React.FC<SeedVcControlsProps> = ({
  form,
  seedModels,
  referenceArtifact,
  projectReferences = [],
  vaultRefs,
  pitchEnabled,
  autoF0Active,
  onUpdateForm,
  onUploadRef,
  onClearRef,
  onSelectProjectRef,
  onReuseVaultRef,
}) => {
  const refInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <>
      <div
        className="studio-panel"
        style={{
          padding: '11px 13px',
          borderColor: referenceArtifact ? 'var(--accent-amber)' : 'var(--border-medium)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600 }}>目标参考音频样本</span>
            <span className="chip">{referenceArtifact ? referenceArtifact.filename : '必填 · 推荐 5–15 秒干声'}</span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn"
              style={{ height: 26, fontSize: 12 }}
              onClick={() => refInputRef.current?.click()}
            >
              <Upload size={12} /> 上传参考样本
            </button>
            {referenceArtifact && (
              <button
                type="button"
                className="btn btn-ghost"
                style={{ height: 26, padding: '0 6px' }}
                onClick={onClearRef}
              >
                <Trash2 size={12} />
              </button>
            )}
            <input
              ref={refInputRef}
              type="file"
              accept="audio/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                onUploadRef(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {projectReferences.length > 1 && onSelectProjectRef && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>本项目已上传参考：</span>
            {projectReferences.map((art) => {
              const active = referenceArtifact?.id === art.id;
              return (
                <button
                  key={art.id}
                  type="button"
                  className={active ? 'btn btn-accent' : 'btn'}
                  style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                  onClick={() => onSelectProjectRef(art)}
                  title={`切换到项目参考 ${art.filename} (${art.id.slice(0, 8)})`}
                >
                  {art.filename}
                </button>
              );
            })}
          </div>
        )}

        {vaultRefs.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>音色库快捷复用：</span>
            {vaultRefs.slice(0, 5).map((v) => (
              <button
                key={v.artifact_id}
                type="button"
                className="btn"
                style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                onClick={() => onReuseVaultRef(v)}
              >
                {v.pinned ? '★ ' : ''}
                {v.display_name || v.filename.replace(/\.[^.]+$/, '')}
              </button>
            ))}
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 10 }}>
        <div className="studio-panel" style={{ padding: '9px 12px' }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>Seed-VC 推理权重</div>
          <select
            className="field-select"
            value={form.seedModel}
            onChange={(e) => onUpdateForm({ seedModel: e.target.value })}
          >
            {seedModels.length > 0 ? (
              seedModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))
            ) : (
              <>
                <option value="seedvc-base-f0">Seed-VC Whisper Base F0（歌声 F0 推荐）</option>
                <option value="seedvc-small-wavenet">Seed-VC Whisper Small</option>
              </>
            )}
          </select>
        </div>

        <label
          className="studio-panel"
          style={{ padding: '10px 13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
        >
          <span style={{ fontSize: 12.5 }}>自动音高匹配（Auto F0）</span>
          <input
            type="checkbox"
            disabled={!pitchEnabled}
            checked={autoF0Active}
            onChange={(e) => onUpdateForm({ autoF0: e.target.checked })}
          />
        </label>
      </div>

      <div
        className="studio-well"
        style={{ padding: '14px 12px', display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}
      >
        {pitchEnabled ? (
          <RotaryKnob
            label="半音升降"
            value={form.pitchShift}
            min={-12}
            max={12}
            step={1}
            unit=" 半音"
            accent="amber"
            onChange={(pitchShift) => onUpdateForm({ pitchShift })}
          />
        ) : (
          <span style={{ fontSize: 12, alignSelf: 'center' }}>选择歌声 F0 模型可移调</span>
        )}
        <RotaryKnob
          label="扩散步数"
          value={form.stepsCount}
          min={10}
          max={100}
          step={5}
          unit=" 步"
          accent="cyan"
          onChange={(stepsCount) => onUpdateForm({ stepsCount })}
        />
        <RotaryKnob
          label="语速缩放"
          value={form.lengthAdjust}
          min={0.7}
          max={1.3}
          step={0.05}
          unit="×"
          accent="violet"
          onChange={(lengthAdjust) => onUpdateForm({ lengthAdjust })}
        />
        <RotaryKnob
          label="引导强度 CFG"
          value={form.cfgRate}
          min={0}
          max={1.5}
          step={0.05}
          accent="cyan"
          onChange={(cfgRate) => onUpdateForm({ cfgRate })}
        />
      </div>
    </>
  );
};
