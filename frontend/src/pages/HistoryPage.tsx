import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw, Trash2 } from 'lucide-react';
import { studioApi } from '@/api/client';
import type { Project } from '@/types/api';
import { ConfirmModal } from '@/components/ConfirmModal';

const STATUS_CN: Record<string, string> = {
  draft: '草稿',
  separated: '已分离',
  converted: '已变声',
  mixed: '已混音',
  completed: '已完成',
  running: '运行中',
  failed: '失败',
};

const MODE_CN: Record<string, string> = {
  song_conversion: '歌曲变声',
  text_dubbing: '文本配音',
  realtime_conversion: '实时变声',
};

export const HistoryPage: React.FC = () => {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pendingDelete, setPendingDelete] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await studioApi.listProjects(1, 50);
      setProjects(res.items ?? []);
    } catch {
      setProjects([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const filtered = projects.filter((p) => {
    const q = query.trim().toLowerCase();
    const matchText = !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
    const matchStatus = statusFilter === 'all' || p.status === statusFilter;
    return matchText && matchStatus;
  });

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await studioApi.deleteProject(pendingDelete.id);
      setPendingDelete(null);
      await loadHistory();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>任务历史</span>
          <span className="slash-sep">/</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            共 {projects.length} 个本地项目记录（SQLite）
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            className="field-input"
            style={{ width: 210, height: 28 }}
            placeholder="搜索项目名称..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            className="field-select"
            style={{ width: 116, height: 28, fontSize: 12 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">全部状态</option>
            <option value="draft">草稿</option>
            <option value="separated">已分离</option>
            <option value="converted">已变声</option>
            <option value="mixed">已混音</option>
          </select>
          <button type="button" className="btn" style={{ height: 28 }} onClick={() => void loadHistory()}>
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      <div className="scroll-page">
        <div style={{ maxWidth: 1160, margin: '0 auto' }}>
          {loading && projects.length === 0 ? (
            <div className="studio-panel" style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)' }}>
              正在读取项目记录…
            </div>
          ) : filtered.length === 0 ? (
            <div className="studio-panel" style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)' }}>
              暂无匹配的历史项目。
            </div>
          ) : (
            <div className="data-list">
              {filtered.map((p) => {
                const dot = p.status === 'mixed' || p.status === 'completed' ? 'green' : p.status === 'failed' ? 'red' : 'blue';
                const created = p.created_at ? new Date(p.created_at).toLocaleString('zh-CN') : '';
                return (
                  <div
                    key={p.id}
                    className="model-row"
                    style={{ gridTemplateColumns: 'minmax(0, 1.7fr) 140px 140px' }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 13.5, fontWeight: 500 }}>{p.name}</span>
                        <span className="chip">{MODE_CN[p.mode] ?? p.mode}</span>
                        <span className="chip mono">{p.id.slice(0, 8)}</span>
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                        创建于 {created}
                      </div>
                    </div>

                    <div style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className={`status-dot ${dot}`} />
                      <span>{STATUS_CN[p.status] ?? p.status}</span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 28 }}
                        onClick={() => {
                          if (p.mode === 'text_dubbing') navigate('/dubbing');
                          else if (p.mode === 'realtime_conversion') navigate('/realtime');
                          else navigate(`/projects/${p.id}`);
                        }}
                      >
                        打开
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ height: 28, padding: '0 8px' }}
                        title="删除项目"
                        onClick={() => setPendingDelete(p)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title="删除历史项目"
        message={`确定删除项目「${pendingDelete?.name ?? ''}」吗？`}
        detail="将同时清理该项目下的本地音频产物与历史记录，无法撤销。"
        confirmLabel="确认删除"
        danger
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
