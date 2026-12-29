import React, { useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookmarkPlus,
  Download,
  History,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { ModelItem, Preset, SongVersion } from '@/types/api';
import type { MissingVoiceWarning } from '../hooks/usePresetsAndVersions';
import { summarizeConversion } from '../utils/conversionParams';

export interface PresetVersionPanelProps {
  open: boolean;
  hasProject: boolean;
  presets: Preset[];
  versions: SongVersion[];
  activeVersionId: string | null;
  models: ModelItem[];
  rvcModels: ModelItem[];
  referenceNames?: Record<string, string>;
  savingPreset: boolean;
  savingVersion: boolean;
  restoringId: string | null;
  deletingPresetId: string | null;
  missingWarning: MissingVoiceWarning | null;
  onClose: () => void;
  onSavePreset: (name: string) => Promise<boolean>;
  onLoadPreset: (preset: Preset) => void;
  onDeletePreset: (presetId: string) => void;
  onSaveVersion: (name: string) => Promise<SongVersion | null>;
  onRestoreVersion: (versionId: string) => void;
  onReassignRvcModel: (modelId: string) => void;
  onDismissWarning: () => void;
}

export const PresetVersionPanel: React.FC<PresetVersionPanelProps> = ({
  open,
  hasProject,
  presets,
  versions,
  activeVersionId,
  models,
  rvcModels,
  referenceNames = {},
  savingPreset,
  savingVersion,
  restoringId,
  deletingPresetId,
  missingWarning,
  onClose,
  onSavePreset,
  onLoadPreset,
  onDeletePreset,
  onSaveVersion,
  onRestoreVersion,
  onReassignRvcModel,
  onDismissWarning,
}) => {
  const [tab, setTab] = useState<'versions' | 'presets'>('versions');
  const [presetName, setPresetName] = useState('');
  const [versionName, setVersionName] = useState('');

  if (!open && !missingWarning) return null;

  return (
    <section
      style={{
        borderBottom: '1px solid var(--border-subtle)',
        background: 'var(--bg-canvas)',
        padding: '10px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        flexShrink: 0,
      }}
    >
      {missingWarning && (
        <div
          className="studio-panel"
          style={{
            padding: '8px 12px',
            borderColor: 'rgba(217,155,67,0.5)',
            background: 'rgba(217,155,67,0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--accent-amber)' }}>
            <AlertTriangle size={14} />
            <span>{missingWarning.message}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {missingWarning.engine === 'rvc' && rvcModels.length > 0 && (
              <select
                className="field-select"
                style={{ height: 25, fontSize: 11.5, width: 'auto', minWidth: 160 }}
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) {
                    onReassignRvcModel(e.target.value);
                    onDismissWarning();
                  }
                }}
              >
                <option value="">重新指定 RVC 音色…</option>
                {rvcModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 24, padding: '0 6px' }}
              onClick={onDismissWarning}
              aria-label="关闭提示"
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}

      {open && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div className="seg">
                <button
                  type="button"
                  className={`seg-item ${tab === 'versions' ? 'active' : ''}`}
                  onClick={() => setTab('versions')}
                >
                  <History size={12} style={{ marginRight: 4 }} />
                  项目版本 ({versions.length})
                </button>
                <button
                  type="button"
                  className={`seg-item ${tab === 'presets' ? 'active' : ''}`}
                  onClick={() => setTab('presets')}
                >
                  <Bookmark size={12} style={{ marginRight: 4 }} />
                  全局预设 ({presets.length})
                </button>
              </div>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                {tab === 'versions'
                  ? '保存并恢复当前项目的音轨与变声/混音参数，重开自动恢复活动版本'
                  : '跨项目复用变声与混音参数组合'}
              </span>
            </div>

            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 24, padding: '0 7px' }}
              onClick={onClose}
              aria-label="收起预设与版本面板"
            >
              <X size={13} />
            </button>
          </div>

          {tab === 'versions' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="field-input"
                  style={{ maxWidth: 280, height: 27, fontSize: 12 }}
                  maxLength={80}
                  disabled={!hasProject || savingVersion}
                  value={versionName}
                  onChange={(e) => setVersionName(e.target.value)}
                  placeholder="输入版本名称，例如：女声清亮定稿"
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 27, fontSize: 12 }}
                  disabled={!hasProject || savingVersion || !versionName.trim()}
                  onClick={async () => {
                    const saved = await onSaveVersion(versionName);
                    if (saved) setVersionName('');
                  }}
                >
                  <BookmarkPlus size={12} /> {savingVersion ? '保存中…' : '保存当前为项目版本'}
                </button>
              </div>

              {versions.length === 0 ? (
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {hasProject
                    ? '当前项目暂无已保存版本。保存后可随时回溯音轨选择与参数，重开项目会自动恢复活动版本。'
                    : '导入原唱创建项目后即可保存与恢复项目版本。'}
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2 }}>
                  {versions.map((ver) => {
                    const isActive = ver.id === activeVersionId;
                    const created = ver.created_at ? new Date(ver.created_at).toLocaleString('zh-CN') : '';
                    return (
                      <div
                        key={ver.id}
                        className="studio-panel"
                        style={{
                          minWidth: 240,
                          maxWidth: 280,
                          padding: '8px 10px',
                          borderColor: isActive ? 'var(--accent-amber)' : 'var(--border-subtle)',
                          background: isActive ? 'rgba(217,155,67,0.08)' : undefined,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 5,
                          flexShrink: 0,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {ver.name}
                          </span>
                          {isActive && (
                            <span className="chip" style={{ fontSize: 10, color: 'var(--accent-amber)' }}>
                              活动版本
                            </span>
                          )}
                        </div>
                        <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {summarizeConversion(ver.conversion, models, referenceNames)}
                        </div>
                        <div className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                          {created}
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 2 }}>
                          <button
                            type="button"
                            className={isActive ? 'btn btn-ghost' : 'btn'}
                            style={{ height: 24, fontSize: 11 }}
                            disabled={restoringId === ver.id}
                            onClick={() => onRestoreVersion(ver.id)}
                          >
                            <RotateCcw size={11} /> {restoringId === ver.id ? '恢复中…' : isActive ? '重新同步' : '恢复此版本'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="field-input"
                  style={{ maxWidth: 280, height: 27, fontSize: 12 }}
                  maxLength={80}
                  disabled={savingPreset}
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="输入全局预设名称，例如：RVC 流行女声常用"
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 27, fontSize: 12 }}
                  disabled={savingPreset || !presetName.trim()}
                  onClick={async () => {
                    const ok = await onSavePreset(presetName);
                    if (ok) setPresetName('');
                  }}
                >
                  <Save size={12} /> {savingPreset ? '保存中…' : '保存当前参数为全局预设'}
                </button>
              </div>

              {presets.length === 0 ? (
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  暂无全局预设。可将当前变声与混音参数存为预设，供所有歌曲项目复用。
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2 }}>
                  {presets.map((p) => (
                    <div
                      key={p.id}
                      className="studio-panel"
                      style={{
                        minWidth: 240,
                        maxWidth: 280,
                        padding: '8px 10px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 5,
                        flexShrink: 0,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {p.name}
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ height: 22, padding: '0 5px' }}
                          disabled={deletingPresetId === p.id}
                          onClick={() => onDeletePreset(p.id)}
                          title="删除预设"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                      <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {summarizeConversion(p.conversion, models, referenceNames)}
                      </div>
                      <div className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                        混音：{p.mix?.preset ?? '默认'} · {p.mix?.format?.toUpperCase() ?? 'WAV'}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 2 }}>
                        <button
                          type="button"
                          className="btn"
                          style={{ height: 24, fontSize: 11 }}
                          onClick={() => onLoadPreset(p)}
                        >
                          <Download size={11} /> 载入参数
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
};
