import React from 'react';
import { Check, Pause, Play, RotateCcw, Scissors, Trash2 } from 'lucide-react';
import { formatTimeSec } from '@/audio/audioMath';
import type { ModelItem, SongVersion } from '@/types/api';
import type { LocalEditPreviewState } from '../hooks/useLocalEdit';

export interface LocalEditPanelProps {
  canEdit: boolean;
  busy: boolean;
  durationSec: number;
  currentPlaySec: number;
  engine: 'seedvc' | 'rvc';
  currentPitch: number;
  rvcModels: ModelItem[];
  startSec: number;
  endSec: number;
  segLenMs: number;
  crossfadeMs: number;
  maxCrossfadeMs: number;
  editName: string;
  overridePitch: number | null;
  overrideRvcModelId: string;
  preview: LocalEditPreviewState | null;
  previewStale: boolean;
  applying: boolean;
  playingMode: 'none' | 'preview' | 'base';
  activeVersion: SongVersion | null;
  undoing: boolean;
  onStartSecChange: (sec: number) => void;
  onEndSecChange: (sec: number) => void;
  onCrossfadeMsChange: (ms: number) => void;
  onEditNameChange: (name: string) => void;
  onOverridePitchChange: (pitch: number | null) => void;
  onOverrideRvcModelChange: (modelId: string) => void;
  onRunPreview: () => void;
  onPlaySeam: (mode: 'preview' | 'base') => void;
  onDiscardPreview: () => void;
  onApplyPreview: () => void;
  onUndoToParent: (parentVersionId: string) => void;
}

export const LocalEditPanel: React.FC<LocalEditPanelProps> = ({
  canEdit,
  busy,
  durationSec,
  currentPlaySec,
  engine,
  currentPitch,
  rvcModels,
  startSec,
  endSec,
  segLenMs,
  crossfadeMs,
  maxCrossfadeMs,
  editName,
  overridePitch,
  overrideRvcModelId,
  preview,
  previewStale,
  applying,
  playingMode,
  activeVersion,
  undoing,
  onStartSecChange,
  onEndSecChange,
  onCrossfadeMsChange,
  onEditNameChange,
  onOverridePitchChange,
  onOverrideRvcModelChange,
  onRunPreview,
  onPlaySeam,
  onDiscardPreview,
  onApplyPreview,
  onUndoToParent,
}) => {
  const rangeValid = segLenMs >= 100 && segLenMs <= 60000;
  const parentVersionId = activeVersion?.parent_version_id ?? null;

  return (
    <div
      className="studio-panel"
      style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Scissors size={14} color="var(--accent-amber)" />
          <span style={{ fontSize: 13, fontWeight: 600 }}>局部重新变声（框选单句重做与接缝试听）</span>
          <span className="chip mono">
            {formatTimeSec(startSec, true)} – {formatTimeSec(endSec, true)}（{(segLenMs / 1000).toFixed(1)}s）
          </span>
        </div>

        {parentVersionId && (
          <button
            type="button"
            className="btn"
            style={{ height: 25, fontSize: 11.5 }}
            disabled={busy || applying || undoing}
            onClick={() => onUndoToParent(parentVersionId)}
            title="恢复到应用局部重做之前的父版本音轨与参数"
          >
            <RotateCcw size={12} /> {undoing ? '撤销中…' : '撤销并恢复上一版'}
          </button>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
        <div className="studio-well" style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--text-muted)' }}>
            <span>起点（秒）</span>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 19, padding: '0 5px', fontSize: 10.5 }}
              onClick={() => onStartSecChange(Number(currentPlaySec.toFixed(1)))}
            >
              取播放位置
            </button>
          </div>
          <input
            type="number"
            className="field-input mono"
            style={{ height: 26, fontSize: 12 }}
            min={0}
            max={Math.max(0, durationSec)}
            step={0.1}
            value={Number(startSec.toFixed(1))}
            onChange={(e) => onStartSecChange(Math.max(0, Number(e.target.value) || 0))}
          />
        </div>

        <div className="studio-well" style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--text-muted)' }}>
            <span>终点（秒）</span>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 19, padding: '0 5px', fontSize: 10.5 }}
              onClick={() => onEndSecChange(Number(currentPlaySec.toFixed(1)))}
            >
              取播放位置
            </button>
          </div>
          <input
            type="number"
            className="field-input mono"
            style={{ height: 26, fontSize: 12 }}
            min={0.1}
            max={Math.max(0.1, durationSec)}
            step={0.1}
            value={Number(endSec.toFixed(1))}
            onChange={(e) => onEndSecChange(Math.max(0, Number(e.target.value) || 0))}
          />
        </div>

        <div className="studio-well" style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}>
            <span>边界交叉淡化</span>
            <span className="mono">{crossfadeMs} ms</span>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0, maxCrossfadeMs)}
            step={5}
            value={crossfadeMs}
            onChange={(e) => onCrossfadeMsChange(Number(e.target.value))}
            style={{ width: '100%', marginTop: 4 }}
          />
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)' }}>
          局部移调
          <select
            className="field-select"
            style={{ width: 'auto', height: 26, fontSize: 11.5 }}
            value={overridePitch === null ? 'inherit' : String(overridePitch)}
            onChange={(e) => onOverridePitchChange(e.target.value === 'inherit' ? null : Number(e.target.value))}
          >
            <option value="inherit">沿用当前（{currentPitch > 0 ? `+${currentPitch}` : currentPitch} 半音）</option>
            {Array.from({ length: 25 }, (_, i) => i - 12).map((s) => (
              <option key={s} value={s}>
                {s === 0 ? '原调' : `${s > 0 ? '+' : ''}${s} 半音`}
              </option>
            ))}
          </select>
        </label>

        {engine === 'rvc' && rvcModels.length > 0 && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)' }}>
            局部音色
            <select
              className="field-select"
              style={{ width: 'auto', maxWidth: 180, height: 26, fontSize: 11.5 }}
              value={overrideRvcModelId}
              onChange={(e) => onOverrideRvcModelChange(e.target.value)}
            >
              <option value="">沿用当前 RVC 音色</option>
              {rvcModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <input
          className="field-input"
          style={{ width: 150, height: 26, fontSize: 11.5 }}
          maxLength={80}
          value={editName}
          onChange={(e) => onEditNameChange(e.target.value)}
          placeholder="应用后的版本名"
        />

        <button
          type="button"
          className="btn btn-accent"
          style={{ height: 26, fontSize: 12, marginLeft: 'auto' }}
          disabled={!canEdit || !rangeValid || busy || applying}
          onClick={onRunPreview}
        >
          <Scissors size={12} /> 试听局部重做
        </button>
      </div>

      {!rangeValid && (
        <div style={{ fontSize: 11.5, color: 'var(--accent-amber)' }}>
          请确保终点大于起点，且选段长度在 0.1 秒到 60 秒之间。
        </div>
      )}

      {preview && (
        <div
          className="studio-well"
          style={{
            padding: '9px 11px',
            borderColor: previewStale ? 'rgba(224,108,117,0.5)' : 'var(--accent-amber)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>
              接缝试听已生成 · {formatTimeSec(preview.segmentStartMs / 1000, true)}–{formatTimeSec(preview.segmentEndMs / 1000, true)}（淡化 {preview.crossfadeMs}ms）
            </span>
            <span style={{ fontSize: 11, color: previewStale ? '#f0959c' : 'var(--text-muted)' }}>
              {previewStale
                ? '基准音轨已变化，请重新生成局部重做试听后再应用。'
                : '从选区前 1 秒起播放可核对边界接缝；应用后将保存为新版本并刷新上方音轨。'}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              style={{ height: 25, fontSize: 11.5 }}
              onClick={() => onPlaySeam('preview')}
            >
              {playingMode === 'preview' ? <Pause size={11} /> : <Play size={11} />}
              {playingMode === 'preview' ? '停止' : '试听接缝（新版）'}
            </button>
            <button
              type="button"
              className="btn"
              style={{ height: 25, fontSize: 11.5 }}
              onClick={() => onPlaySeam('base')}
            >
              {playingMode === 'base' ? <Pause size={11} /> : <Play size={11} />}
              {playingMode === 'base' ? '停止' : '同位置原轨'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 25, fontSize: 11.5 }}
              disabled={applying || busy || previewStale}
              onClick={onApplyPreview}
            >
              <Check size={11} /> {applying ? '应用中…' : '应用到音轨'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 25, padding: '0 7px', fontSize: 11.5 }}
              disabled={applying}
              onClick={onDiscardPreview}
              title="丢弃试听并保留原轨"
            >
              <Trash2 size={11} /> 丢弃
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
