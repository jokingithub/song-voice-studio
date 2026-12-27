import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, Play, RotateCcw, Search, Trash2 } from 'lucide-react';
import { useProjectStore } from '@/stores/projectStore';

export const HistoryPage: React.FC = () => {
  const { projects, selectProject, deleteProject } = useProjectStore();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const filtered = projects.filter((p) => {
    const matchText =
      p.name.toLowerCase().includes(query.toLowerCase()) ||
      (p.source_filename ?? '').toLowerCase().includes(query.toLowerCase());
    const matchStatus = statusFilter === 'all' || p.status === statusFilter;
    return matchText && matchStatus;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 1280, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>任务历史</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
            桌面端与云端共享统一项目结构，支持断点复用、一键重跑与产物下载
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          <div className="studio-well" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px', height: 38 }}>
            <Search size={14} color="var(--text-muted)" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索项目名或原唱文件..."
              style={{
                background: 'transparent',
                border: 'none',
                outline: 'none',
                color: 'var(--text-primary)',
                fontSize: 13,
              }}
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{
              height: 38,
              padding: '0 12px',
              borderRadius: 10,
              background: '#121620',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-medium)',
            }}
          >
            <option value="all">全部状态</option>
            <option value="completed">已完成</option>
            <option value="running">运行中</option>
            <option value="failed">失败</option>
          </select>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {filtered.map((proj) => (
          <div
            key={proj.id}
            className="studio-panel"
            style={{
              padding: 16,
              display: 'grid',
              gridTemplateColumns: '64px minmax(0, 1.4fr) 170px 220px',
              gap: 16,
              alignItems: 'center',
            }}
          >
            <img
              src={proj.cover_image ?? '/assets/voice-cover-amber.jpg'}
              alt={proj.name}
              style={{ width: 64, height: 64, borderRadius: 12, objectFit: 'cover' }}
            />

            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 15, fontWeight: 600 }}>{proj.name}</span>
                <span
                  className="mono"
                  style={{
                    fontSize: 10,
                    padding: '2px 7px',
                    borderRadius: 99,
                    background:
                      proj.deployment_mode === 'cloud'
                        ? 'rgba(56,189,248,0.16)'
                        : 'rgba(245,166,35,0.16)',
                    color: proj.deployment_mode === 'cloud' ? '#7dd3fc' : '#ffc457',
                  }}
                >
                  {proj.deployment_mode === 'cloud' ? '云端' : '桌面端'}
                </span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                原唱：{proj.source_filename} · 目标音色：{proj.target_voice_name}
              </div>
            </div>

            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span
                style={{
                  color:
                    proj.status === 'completed'
                      ? '#34d399'
                      : proj.status === 'running'
                      ? '#f5a623'
                      : '#fb7185',
                }}
              >
                ● {proj.status === 'completed' ? '已完成' : proj.status === 'running' ? '运行中' : proj.status === 'failed' ? '失败' : '草稿'}
              </span>
              <span>引擎：{proj.engine === 'rvc' ? 'RVC' : 'Seed-VC'}</span>
              <span>耗时：{proj.processing_sec ?? '--'}秒</span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                className="btn btn-cyan"
                onClick={() => {
                  selectProject(proj.id);
                  navigate(`/projects/${proj.id}`);
                }}
              >
                <Play size={14} /> 打开
              </button>
              <button className="btn" title="下载导出歌曲">
                <Download size={14} />
              </button>
              <button className="btn" title="重新运行">
                <RotateCcw size={14} />
              </button>
              <button className="btn" onClick={() => deleteProject(proj.id)} title="删除项目">
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
