import React, { useEffect } from 'react';
import { CheckCircle2, Cpu, Download, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { useModelStore } from '@/stores/modelStore';

export const ModelsPage: React.FC = () => {
  const { models, refreshModels, startDownload, toggleLoadModel, deleteModel } = useModelStore();

  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 1280, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>模型管理</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
            查看本机模型安装状态，并从魔搭一键下载可用模型文件
          </p>
        </div>
        <button className="btn" onClick={() => void refreshModels()}>
          <RefreshCw size={14} /> 刷新模型状态
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {models.map((m) => (
          <div
            key={m.id}
            className="studio-panel"
            style={{
              padding: 18,
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1.5fr) 180px 210px',
              gap: 16,
              alignItems: 'center',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  className="mono"
                  style={{
                    fontSize: 11,
                    padding: '2px 8px',
                    borderRadius: 99,
                    background:
                      m.engine === 'uvr5'
                        ? 'rgba(245,166,35,0.16)'
                        : m.engine === 'rvc'
                        ? 'rgba(167,139,250,0.16)'
                        : 'rgba(56,189,248,0.16)',
                    color:
                      m.engine === 'uvr5'
                        ? '#ffc457'
                        : m.engine === 'rvc'
                        ? '#ddd6fe'
                        : '#7dd3fc',
                  }}
                >
                  {m.engine.toUpperCase()}
                </span>
                <span style={{ fontSize: 15, fontWeight: 600 }}>{m.name}</span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {m.version}
                </span>
                <span
                  className="mono"
                  style={{
                    fontSize: 10.5,
                    padding: '2px 7px',
                    borderRadius: 99,
                    color: m.status === 'ready' ? '#34d399' : m.status === 'downloading' ? '#fbbf24' : '#fda4af',
                    background:
                      m.status === 'ready'
                        ? 'rgba(52,211,153,0.12)'
                        : m.status === 'downloading'
                        ? 'rgba(251,191,36,0.12)'
                        : 'rgba(251,113,133,0.12)',
                  }}
                >
                  {m.status === 'ready' ? '已安装' : m.status === 'downloading' ? '下载中' : m.status === 'error' ? '下载失败' : '未安装'}
                </span>
              </div>
              <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                {m.description}
              </p>
              {m.files && m.files.length > 0 && (
                <div className="mono" style={{ marginTop: 6, fontSize: 10.5, color: 'var(--text-muted)' }}>
                  文件 · {m.files.join(' · ')}
                </div>
              )}
              {m.download_error && (
                <div style={{ marginTop: 6, fontSize: 11.5, color: '#fda4af' }}>{m.download_error}</div>
              )}
              {m.status === 'downloading' && (
                <div style={{ marginTop: 10 }}>
                  <div style={{ height: 6, borderRadius: 99, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${m.download_progress ?? 0}%`,
                        height: '100%',
                        background: 'linear-gradient(90deg, #f5a623, #38bdf8)',
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span>体积：{m.size_bytes ? `${(m.size_bytes / 1024 / 1024).toFixed(0)} MB` : '--'}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <Cpu size={12} /> 显存约 {m.vram_mb ?? 1500} MB
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 5, color: m.sha256_verified ? '#34d399' : 'var(--text-muted)' }}>
                <ShieldCheck size={12} /> {m.sha256_verified ? 'SHA256 已校验' : '未下载'}
              </span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              {m.status === 'ready' ? (
                <>
                  <button
                    className={m.loaded ? 'btn btn-cyan' : 'btn'}
                    onClick={() => toggleLoadModel(m.id)}
                  >
                    <CheckCircle2 size={14} /> {m.loaded ? '常驻显存中' : '预加载显存'}
                  </button>
                  <button className="btn" onClick={() => deleteModel(m.id)} title="卸载模型">
                    <Trash2 size={14} />
                  </button>
                </>
              ) : m.downloadable ? (
                <button
                  className="btn btn-primary"
                  disabled={m.status === 'downloading'}
                  onClick={() => void startDownload(m.id)}
                >
                  <Download size={14} />
                  {m.status === 'downloading'
                    ? '下载中 ' + Math.round(m.download_progress ?? 0) + '%'
                    : m.status === 'error'
                    ? '重试下载'
                    : '一键下载'}
                </button>
              ) : (
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>需手动导入</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
