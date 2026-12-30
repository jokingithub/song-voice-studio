import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Layers, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import type { Project } from '@/types/api';
import { songApi } from '../api';
import { SONG_STATUS_CN } from '../constants';

const STAGE_INDEX: Record<string, number> = {
  draft: 1,
  separated: 2,
  converted: 3,
  mixed: 4,
  completed: 4,
};

const STAGE_LABELS = ['原唱', '分离', '变声', '混音'];

export const SongProjectsPage: React.FC = () => {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pendingDelete, setPendingDelete] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const res = await songApi.listProjects(1, 50);
      const songOnly = (res.items ?? []).filter(
        (p) => p.mode === 'song_conversion' && !p.name.startsWith('音色库 · '),
      );
      setProjects(songOnly);
    } catch {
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
    const matchS = statusFilter === 'all' || p.status === statusFilter;
    return matchQ && matchS;
  });

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await songApi.deleteProject(pendingDelete.id);
      setPendingDelete(null);
      await loadProjects();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>歌曲工作台</span>
          <span className="slash-sep">/</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            共 {projects.length} 个歌曲工程 · 点选项目进入多轨工作台
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn"
            style={{ height: 28 }}
            onClick={() => void loadProjects()}
            disabled={loading}
          >
            <RefreshCw size={13} /> 刷新
          </button>
          <button
            type="button"
            className="btn"
            style={{ height: 28 }}
            onClick={() => navigate('/batch')}
          >
            <Layers size={13} /> 批量处理中心
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 28 }}
            onClick={() => navigate('/projects/new')}
          >
            <Plus size={14} /> 新建歌曲项目
          </button>
        </div>
      </div>

      <div className="filter-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 240, flexWrap: 'wrap' }}>
          <input
            className="field-input"
            style={{ maxWidth: 280, height: 28 }}
            placeholder="搜索歌曲项目名称..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="seg">
            {(
              [
                ['all', '全部'],
                ['draft', '草稿'],
                ['separated', '已分离'],
                ['converted', '已变声'],
                ['mixed', '已混音'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`seg-item ${statusFilter === k ? 'active' : ''}`}
                onClick={() => setStatusFilter(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          显示 {filtered.length} / {projects.length}
        </span>
      </div>

      <div className="scroll-page">
        {loading && projects.length === 0 ? (
          <div className="studio-panel" style={{ padding: 36, textAlign: 'center', color: 'var(--text-secondary)' }}>
            正在加载本地歌曲项目…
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
            <div style={{ fontSize: 14, fontWeight: 500 }}>
              {projects.length === 0 ? '还没有歌曲变声项目' : '没有匹配的歌曲项目'}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              {projects.length === 0
                ? '点击下方按钮新建项目，导入原唱即可开始人声分离、音色变换与混音导出。'
                : '尝试清空搜索词或切换状态筛选。'}
            </div>
            {projects.length === 0 && (
              <button type="button" className="btn btn-primary" onClick={() => navigate('/projects/new')}>
                <Plus size={14} /> 新建第一个歌曲项目
              </button>
            )}
          </div>
        ) : (
          <div className="wb-proj-grid">
            {filtered.map((p) => {
              const stageIdx = STAGE_INDEX[p.status] ?? 1;
              const isDone = p.status === 'mixed' || p.status === 'completed';
              const dotClass = isDone ? 'green' : p.status === 'failed' ? 'red' : 'blue';
              const updated =
                p.updated_at || p.created_at ? new Date(p.updated_at || p.created_at).toLocaleString('zh-CN') : '';

              return (
                <article
                  key={p.id}
                  className="wb-proj-card"
                  onClick={() => navigate(`/projects/${p.id}`)}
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
                      {SONG_STATUS_CN[p.status] ?? p.status}
                    </span>
                  </div>

                  <div className="wb-stage-track">
                    {STAGE_LABELS.map((lbl, idx) => {
                      const reached = idx + 1 <= stageIdx;
                      return (
                        <div key={lbl} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <div className={`wb-stage-bar ${reached ? (isDone ? 'final' : 'done') : ''}`} />
                          <span style={{ fontSize: 10, color: reached ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
                            {lbl}
                          </span>
                        </div>
                      );
                    })}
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
                        title="删除项目"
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
                          navigate(`/projects/${p.id}`);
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

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title="删除歌曲项目"
        message={`确定删除项目「${pendingDelete?.name ?? ''}」吗？`}
        detail="将同时清理该项目下的所有音轨与混音文件，无法撤销。"
        confirmLabel="确认删除"
        danger
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
