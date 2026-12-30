import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, FolderPlus, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { studioApi } from '@/api/client';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import type { Project, ProjectMode } from '@/types/api';

const MODE_LABELS: Record<ProjectMode, string> = {
  song_conversion: '歌曲工程',
  text_dubbing: '配音工程',
  realtime_conversion: '实时工程',
};

const STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  running: '处理中',
  separated: '已分离',
  converted: '已变声',
  mixed: '已混音',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

export interface StudioProjectListViewProps {
  title: string;
  subtitle: string;
  basePath: string;
  defaultCreateMode: ProjectMode;
  createPlaceholder: string;
  createButtonLabel: string;
  emptyTitle: string;
  emptyDescription: string;
  preferredModes?: ProjectMode[];
}

export const StudioProjectListView: React.FC<StudioProjectListViewProps> = ({
  title,
  subtitle,
  basePath,
  defaultCreateMode,
  createPlaceholder,
  createButtonLabel,
  emptyTitle,
  emptyDescription,
  preferredModes,
}) => {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'preferred' | 'all'>(preferredModes?.length ? 'preferred' : 'all');
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingDelete, setPendingDelete] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await studioApi.listProjects(1, 80);
      const visible = (res.items ?? []).filter((p) => !p.name.startsWith('音色库 · '));
      setProjects(visible);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载工程列表失败');
      setProjects([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const filtered = projects.filter((p) => {
    const q = query.trim().toLowerCase();
    const matchQ = !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
    const matchScope =
      scope === 'all' || !preferredModes?.length || preferredModes.includes(p.mode);
    return matchQ && matchScope;
  });

  const handleCreate = async () => {
    setCreating(true);
    setErrorMsg('');
    try {
      const name = newName.trim() || `${createPlaceholder} ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
      const created = await studioApi.createProject(name, defaultCreateMode);
      setCreateOpen(false);
      setNewName('');
      navigate(`${basePath}/${created.id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '创建工程失败');
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await studioApi.deleteProject(pendingDelete.id);
      setPendingDelete(null);
      await loadProjects();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除工程失败');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap' }}>{title}</span>
          <span className="slash-sep">/</span>
          <span
            className="mono"
            style={{
              fontSize: 11,
              color: 'var(--text-muted)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            共 {projects.length} 个工程 · {subtitle}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <button
            type="button"
            className="btn"
            style={{ height: 28 }}
            disabled={loading}
            onClick={() => void loadProjects()}
          >
            <RefreshCw size={13} /> 刷新
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 28 }}
            onClick={() => setCreateOpen(true)}
          >
            <Plus size={14} /> {createButtonLabel}
          </button>
        </div>
      </div>

      <div className="filter-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 240, flexWrap: 'wrap' }}>
          <input
            className="field-input"
            style={{ width: 260, height: 28 }}
            placeholder="搜索工程名称或 ID..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {preferredModes && preferredModes.length > 0 && (
            <div className="seg">
              <button
                type="button"
                className={`seg-item ${scope === 'preferred' ? 'active' : ''}`}
                onClick={() => setScope('preferred')}
              >
                推荐工程
              </button>
              <button
                type="button"
                className={`seg-item ${scope === 'all' ? 'active' : ''}`}
                onClick={() => setScope('all')}
              >
                全部工程 ({projects.length})
              </button>
            </div>
          )}
        </div>
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          显示 {filtered.length} / {projects.length}
        </span>
      </div>

      <div className="scroll-page">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {errorMsg && (
            <div
              className="studio-panel"
              style={{ padding: '10px 14px', borderColor: 'rgba(224,108,117,0.45)', color: '#f0959c', fontSize: 12.5 }}
            >
              {errorMsg}
            </div>
          )}

          {loading && projects.length === 0 ? (
            <div className="studio-panel" style={{ padding: 36, textAlign: 'center', color: 'var(--text-secondary)' }}>
              正在加载本地工程列表…
            </div>
          ) : filtered.length === 0 ? (
            <div
              className="studio-panel"
              style={{
                padding: '44px 24px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 600 }}>
                {projects.length === 0 ? emptyTitle : '当前筛选下暂无匹配工程'}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', maxWidth: 460, lineHeight: 1.6 }}>
                {projects.length === 0
                  ? emptyDescription
                  : '可以切换到「全部工程」查看其他类型工程，或直接新建一个专属工程。'}
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                {scope === 'preferred' && projects.length > 0 && (
                  <button type="button" className="btn" onClick={() => setScope('all')}>
                    查看全部工程 ({projects.length})
                  </button>
                )}
                <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
                  <Plus size={14} /> {createButtonLabel}
                </button>
              </div>
            </div>
          ) : (
            <div className="wb-proj-grid">
              {filtered.map((p) => {
                const isDone = p.status === 'mixed' || p.status === 'completed';
                const dotClass = isDone ? 'green' : p.status === 'failed' ? 'red' : 'blue';
                const updated =
                  p.updated_at || p.created_at
                    ? new Date(p.updated_at || p.created_at).toLocaleString('zh-CN')
                    : '';

                return (
                  <article
                    key={p.id}
                    className="wb-proj-card"
                    onClick={() => navigate(`${basePath}/${p.id}`)}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                          lineHeight: 1.38,
                          wordBreak: 'break-word',
                        }}
                        title={p.name}
                      >
                        {p.name}
                      </div>
                      <span className="chip" style={{ flexShrink: 0 }}>
                        <span className={`status-dot ${dotClass}`} />
                        {STATUS_LABELS[p.status] ?? p.status}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="chip">{MODE_LABELS[p.mode] ?? p.mode}</span>
                      {p.source_filename && (
                        <span
                          className="mono"
                          style={{
                            fontSize: 11,
                            color: 'var(--text-secondary)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            maxWidth: 200,
                          }}
                          title={p.source_filename}
                        >
                          {p.source_filename}
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        paddingTop: 10,
                        borderTop: '1px solid var(--border-subtle)',
                      }}
                    >
                      <div
                        className="mono"
                        style={{
                          fontSize: 10.5,
                          color: 'var(--text-muted)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {p.id.slice(0, 8)} · {updated}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ height: 26, padding: '0 7px' }}
                          title="删除工程"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDelete(p);
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn"
                          style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`${basePath}/${p.id}`);
                          }}
                        >
                          打开 <ArrowRight size={12} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Create Project Modal */}
      {createOpen && (
        <div
          className="crop-backdrop"
          onClick={() => !creating && setCreateOpen(false)}
        >
          <div
            className="crop-dialog"
            style={{ width: 'min(440px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="crop-header">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13.5, fontWeight: 600 }}>
                <FolderPlus size={15} color="var(--accent-amber)" /> {createButtonLabel}
              </span>
            </div>
            <div className="crop-body">
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
                工程名称
                <input
                  autoFocus
                  className="field-input"
                  placeholder={`例如：${createPlaceholder}`}
                  value={newName}
                  disabled={creating}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !creating) void handleCreate();
                    if (e.key === 'Escape' && !creating) setCreateOpen(false);
                  }}
                />
              </label>
            </div>
            <div className="crop-footer">
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>创建后将直接进入该工程工作区</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  disabled={creating}
                  onClick={() => setCreateOpen(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={creating}
                  onClick={() => void handleCreate()}
                >
                  {creating ? '创建中…' : '创建并进入'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title="删除工程"
        message={`确定删除工程「${pendingDelete?.name ?? ''}」吗？`}
        detail="将同时清理该工程下的音轨、产物与任务记录，无法撤销。"
        confirmLabel="确认删除"
        danger
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
