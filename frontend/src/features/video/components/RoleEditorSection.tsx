import React from 'react';
import { Copy, Play, Plus, Square, Trash2, Upload, Users } from 'lucide-react';
import type { Artifact, ReferenceVaultItem, ScriptRole } from '@/types/api';

export const MAX_ROLE_PROMPT_DURATION_MS = 30_000;

export function isEligibleRoleArtifact(a: Artifact): boolean {
  return (
    (a.kind === 'reference' ||
      a.kind === 'source' ||
      a.kind === 'vocals' ||
      a.kind === 'processed' ||
      a.kind === 'slice' ||
      a.kind === 'recording') &&
    a.duration_ms != null &&
    a.duration_ms > 0 &&
    a.duration_ms <= MAX_ROLE_PROMPT_DURATION_MS
  );
}

interface RoleEditorSectionProps {
  projectId: string;
  roles: ScriptRole[];
  eligibleProjectArtifacts: Artifact[];
  ineligibleProjectCount: number;
  vaultRefs: ReferenceVaultItem[];
  copyingVaultRoleIndex: number | null;
  playingId: string | null;
  disabled: boolean;
  onChangeRoles: (roles: ScriptRole[]) => void;
  onUploadRoleReference: (roleIndex: number, file: File) => void;
  onCopyVaultReferenceToRole: (roleIndex: number, vaultItem: ReferenceVaultItem) => void;
  onTogglePlay: (artifactId: string) => void;
}

export const RoleEditorSection: React.FC<RoleEditorSectionProps> = ({
  projectId,
  roles,
  eligibleProjectArtifacts,
  ineligibleProjectCount,
  vaultRefs,
  copyingVaultRoleIndex,
  playingId,
  disabled,
  onChangeRoles,
  onUploadRoleReference,
  onCopyVaultReferenceToRole,
  onTogglePlay,
}) => {
  const defaultPromptId = eligibleProjectArtifacts[0]?.id ?? '';
  const eligibleIds = new Set(eligibleProjectArtifacts.map((a) => a.id));

  // Only list vault items from other projects that are <= 30s (or unknown duration, validated on upload)
  const copyableVaultItems = vaultRefs.filter(
    (v) =>
      v.project_id !== projectId &&
      (v.duration_ms == null || (v.duration_ms > 0 && v.duration_ms <= MAX_ROLE_PROMPT_DURATION_MS)),
  );

  const addRole = () => {
    const idx = roles.length + 1;
    onChangeRoles([
      ...roles,
      {
        name: `角色${idx}`,
        prompt_artifact_id: defaultPromptId,
        prompt_text: '',
        instruction: '',
        speed: 1,
      },
    ]);
  };

  const updateRole = (index: number, patch: Partial<ScriptRole>) => {
    onChangeRoles(roles.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const removeRole = (index: number) => {
    onChangeRoles(roles.filter((_, i) => i !== index));
  };

  return (
    <div className="studio-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 14 }}>
          <Users size={15} color="var(--accent-amber)" /> 角色音色配置 ({roles.length})
          <span style={{ fontSize: 11.5, fontWeight: 400, color: 'var(--text-muted)' }}>
            仅限本项目 ≤ 30 秒音频{ineligibleProjectCount > 0 ? `（已过滤 ${ineligibleProjectCount} 条超长或无效音频）` : ''}
          </span>
        </div>
        <button type="button" className="btn btn-ghost" disabled={disabled} onClick={addRole}>
          <Plus size={13} /> 新增角色
        </button>
      </div>

      {roles.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 2px' }}>
          尚未配置角色音色。没有参考声源时也可直接编辑并保存台词；合成前请为角色上传或从音色库复制 ≤ 30 秒参考音频到本项目。
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: 10 }}>
          {roles.map((role, index) => {
            const hasValidPrompt = Boolean(role.prompt_artifact_id && eligibleIds.has(role.prompt_artifact_id));
            const isCopying = copyingVaultRoleIndex === index;

            return (
              <div
                key={`role_${index}`}
                className="studio-well"
                style={{
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  borderColor: !hasValidPrompt ? 'rgba(245,166,35,0.4)' : undefined,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    className="field-input"
                    style={{ flex: 1, fontWeight: 600 }}
                    value={role.name}
                    placeholder="角色名称（如 A / 旁白）"
                    disabled={disabled}
                    onChange={(e) => updateRole(index, { name: e.target.value })}
                  />
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5 }}>
                    语速
                    <input
                      type="number"
                      className="field-input"
                      style={{ width: 64 }}
                      min={0.5}
                      max={2}
                      step={0.05}
                      value={role.speed ?? 1}
                      disabled={disabled}
                      onChange={(e) => updateRole(index, { speed: Number(e.target.value) || 1 })}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-danger-soft"
                    style={{ height: 28, padding: '0 8px' }}
                    disabled={disabled}
                    title="删除角色"
                    onClick={() => removeRole(index)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>

                {/* Current-project <= 30s audio selector */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <select
                    className="field-select"
                    style={{ flex: 1, minWidth: 0 }}
                    value={hasValidPrompt ? role.prompt_artifact_id : ''}
                    disabled={disabled || isCopying}
                    onChange={(e) => updateRole(index, { prompt_artifact_id: e.target.value })}
                  >
                    <option value="">选择本项目 ≤30s 参考音频…</option>
                    {eligibleProjectArtifacts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.filename} ({a.kind} · {((a.duration_ms ?? 0) / 1000).toFixed(1)}s)
                      </option>
                    ))}
                  </select>
                  {hasValidPrompt && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ height: 28, padding: '0 8px' }}
                      onClick={() => onTogglePlay(role.prompt_artifact_id)}
                    >
                      {playingId === role.prompt_artifact_id ? <Square size={11} /> : <Play size={11} />}
                    </button>
                  )}
                  <label
                    className="btn btn-ghost"
                    style={{ height: 28, padding: '0 8px', cursor: disabled ? 'not-allowed' : 'pointer' }}
                    title="上传 ≤30s 参考音到本项目"
                  >
                    <Upload size={12} />
                    <input
                      type="file"
                      accept="audio/*"
                      style={{ display: 'none' }}
                      disabled={disabled || isCopying}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onUploadRoleReference(index, file);
                        e.currentTarget.value = '';
                      }}
                    />
                  </label>
                </div>

                {/* Copy from other project's reference vault into current project */}
                {copyableVaultItems.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Copy size={12} color="var(--text-muted)" />
                    <select
                      className="field-select"
                      style={{ flex: 1, minWidth: 0, height: 26, fontSize: 11.5 }}
                      value=""
                      disabled={disabled || isCopying}
                      onChange={(e) => {
                        const artId = e.target.value;
                        const found = copyableVaultItems.find((v) => v.artifact_id === artId);
                        if (found) onCopyVaultReferenceToRole(index, found);
                      }}
                    >
                      <option value="">
                        {isCopying ? '正在复制参考音频到本项目…' : '从其他项目音色库复制到本项目…'}
                      </option>
                      {copyableVaultItems.map((v) => (
                        <option key={v.artifact_id} value={v.artifact_id}>
                          {v.display_name || v.filename} · {v.project_name}
                          {v.duration_ms != null ? ` (${(v.duration_ms / 1000).toFixed(1)}s)` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {!hasValidPrompt && (
                  <div style={{ fontSize: 11, color: '#fcd34d' }}>
                    尚未绑定本项目 ≤30s 有效参考音：保存台词时不会提交此空角色，绑定后再合成对应台词。
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <input
                    className="field-input"
                    style={{ fontSize: 11.5 }}
                    value={role.prompt_text ?? ''}
                    placeholder="参考音频原文（可选，提升相似度）"
                    disabled={disabled}
                    onChange={(e) => updateRole(index, { prompt_text: e.target.value })}
                  />
                  <input
                    className="field-input"
                    style={{ fontSize: 11.5 }}
                    value={role.instruction ?? ''}
                    placeholder="情绪/风格指令（如：自然沉稳）"
                    disabled={disabled}
                    onChange={(e) => updateRole(index, { instruction: e.target.value })}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
