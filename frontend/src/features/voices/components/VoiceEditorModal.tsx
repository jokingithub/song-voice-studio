import React, { useRef } from 'react';
import { X } from 'lucide-react';
import { PRESET_TAGS, VOICE_COVERS } from '../constants';
import type { VoiceEditorDraft, VoiceEntry } from '../types';

export interface VoiceEditorModalProps {
  mode: 'create' | 'edit' | null;
  editingItem: VoiceEntry | null;
  draft: VoiceEditorDraft;
  saving: boolean;
  onUpdateDraft: (patch: Partial<VoiceEditorDraft>) => void;
  onClose: () => void;
  onSave: () => void;
}

export const VoiceEditorModal: React.FC<VoiceEditorModalProps> = ({
  mode,
  editingItem,
  draft,
  saving,
  onUpdateDraft,
  onClose,
  onSave,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!mode) return null;

  return (
    <div
      className="crop-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="crop-dialog" style={{ width: 'min(520px, 100%)' }} role="dialog" aria-modal="true">
        <div className="crop-header">
          <div style={{ fontSize: 14, fontWeight: 600 }}>
            {mode === 'create'
              ? '新建参考音色'
              : editingItem?.kind === 'rvc'
              ? '编辑 RVC 模型音色信息'
              : '编辑参考音色信息'}
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 26, padding: '0 7px' }}
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>

        <div className="crop-body" style={{ gap: 12 }}>
          {mode === 'create' && (
            <div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
                参考干声文件（推荐 5–15 秒 WAV / MP3）
              </div>
              <div
                className="studio-well"
                style={{
                  padding: '9px 11px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  cursor: 'pointer',
                }}
                onClick={() => fileInputRef.current?.click()}
              >
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {draft.file ? draft.file.name : '点击选择本地音频文件'}
                </span>
                <span className="chip">选择文件</span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  onUpdateDraft({
                    file: f,
                    ...(f && !draft.name.trim() ? { name: f.name.replace(/\.[^.]+$/, '') } : {}),
                  });
                }}
              />
            </div>
          )}

          <div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>音色名称</div>
            <input
              className="field-input"
              value={draft.name}
              onChange={(e) => onUpdateDraft({ name: e.target.value })}
              placeholder="例如：御姐音 · 鹤纪"
            />
          </div>

          <div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
              标签（逗号或空格分隔）
            </div>
            <input
              className="field-input"
              value={draft.tags}
              onChange={(e) => onUpdateDraft({ tags: e.target.value })}
              placeholder="例如：女声, 御姐, 唱歌"
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
              {PRESET_TAGS.map((tg) => {
                const active = draft.tags.split(/[,，\s]+/).includes(tg);
                return (
                  <button
                    key={tg}
                    type="button"
                    className="chip"
                    style={{
                      cursor: 'pointer',
                      borderColor: active ? 'var(--accent-amber)' : undefined,
                      color: active ? 'var(--accent-amber)' : undefined,
                    }}
                    onClick={() => {
                      const cur = draft.tags
                        .split(/[,，\s]+/)
                        .map((s) => s.trim())
                        .filter(Boolean);
                      const next = cur.includes(tg) ? cur.filter((x) => x !== tg) : [...cur, tg];
                      onUpdateDraft({ tags: next.join(', ') });
                    }}
                  >
                    {tg}
                  </button>
                );
              })}
            </div>
          </div>

          {(mode === 'create' || editingItem?.kind === 'reference') && (
            <div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
                参考音频原文（选填，用于文本配音零样本克隆）
              </div>
              <input
                className="field-input"
                value={draft.promptText}
                onChange={(e) => onUpdateDraft({ promptText: e.target.value })}
                placeholder="填写参考干声中的台词原文..."
              />
            </div>
          )}

          <div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>备注说明</div>
            <input
              className="field-input"
              value={draft.note}
              onChange={(e) => onUpdateDraft({ note: e.target.value })}
              placeholder="例如：适合抒情慢歌"
            />
          </div>

          <div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>封面质感</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {VOICE_COVERS.map((src, idx) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => onUpdateDraft({ coverIdx: idx })}
                  style={{
                    height: 52,
                    padding: 0,
                    borderRadius: 6,
                    overflow: 'hidden',
                    border: draft.coverIdx === idx ? '1.5px solid var(--accent-amber)' : '1px solid var(--border-subtle)',
                    cursor: 'pointer',
                  }}
                >
                  <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="crop-footer">
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={draft.pinned}
              onChange={(e) => onUpdateDraft({ pinned: e.target.checked })}
            />{' '}
            收藏置顶
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || !draft.name.trim() || (mode === 'create' && !draft.file)}
              onClick={onSave}
            >
              {saving ? '保存中…' : mode === 'create' ? '上传并保存音色' : '保存修改'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
