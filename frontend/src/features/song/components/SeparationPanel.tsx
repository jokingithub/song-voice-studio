import React from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import type { ModelItem } from '@/types/api';
import type { SeparationFormState } from '../types';

export interface SeparationPanelProps {
  form: SeparationFormState;
  uvrModels: ModelItem[];
  hasSource: boolean;
  hasSeparated: boolean;
  busy: boolean;
  onUpdateForm: (patch: Partial<SeparationFormState>) => void;
  onStartSeparation: () => void;
  onNextStep: () => void;
}

export const SeparationPanel: React.FC<SeparationPanelProps> = ({
  form,
  uvrModels,
  hasSource,
  hasSeparated,
  busy,
  onUpdateForm,
  onStartSeparation,
  onNextStep,
}) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>UVR5 人声与伴奏分离</h2>
        <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
          调用本地 audio-separator GPU 推理，分离完成后上方自动新增「人声干声」与「纯净伴奏」
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.1fr 1fr', gap: 12 }}>
        <div className="studio-panel" style={{ padding: 12 }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>分离模型</div>
          <select
            className="field-select"
            value={form.modelId}
            onChange={(e) => onUpdateForm({ modelId: e.target.value })}
          >
            {uvrModels.length > 0 ? (
              uvrModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))
            ) : (
              <>
                <option value="bs-roformer">BS-RoFormer</option>
                <option value="uvr-mdx-net-inst-hq-5">UVR-MDX-NET-Inst_HQ_5</option>
              </>
            )}
          </select>
        </div>

        <div className="studio-panel" style={{ padding: 12 }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>质量预设</div>
          <div className="seg" style={{ width: '100%' }}>
            {(
              [
                ['vocal_quality', '母带人声'],
                ['fast_preview', '极速预览'],
                ['karaoke_clean', '纯净伴奏'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`seg-item ${form.preset === k ? 'active' : ''}`}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => onUpdateForm({ preset: k })}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <label
          className="studio-panel"
          style={{ padding: '11px 13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
        >
          <span>开启去混响</span>
          <input
            type="checkbox"
            checked={form.dereverb}
            onChange={(e) => onUpdateForm({ dereverb: e.target.checked })}
          />
        </label>
        <label
          className="studio-panel"
          style={{ padding: '11px 13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
        >
          <span>开启底噪抑制</span>
          <input
            type="checkbox"
            checked={form.denoise}
            onChange={(e) => onUpdateForm({ denoise: e.target.checked })}
          />
        </label>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
        {hasSeparated ? (
          <>
            <button type="button" className="btn" disabled={busy} onClick={onStartSeparation}>
              <RefreshCw size={13} /> 重新分离
            </button>
            <button type="button" className="btn btn-primary" onClick={onNextStep}>
              下一步：选择音色 <ArrowRight size={13} />
            </button>
          </>
        ) : (
          <>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {hasSource ? '点击开始提取无损人声与伴奏' : '请先在第 01 步导入原唱'}
            </span>
            <button
              type="button"
              className="btn btn-accent"
              disabled={!hasSource || busy}
              onClick={onStartSeparation}
            >
              开始分离人声
            </button>
          </>
        )}
      </div>
    </div>
  );
};
