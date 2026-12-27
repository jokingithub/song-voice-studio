import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Download, FolderOpen, RefreshCw, Upload } from 'lucide-react';
import { useModelStore } from '@/stores/modelStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { openFolderDesktop } from '@/utils/desktopBridge';
import { ModelImportModal } from '@/components/ModelImportModal';

function formatBytesHuman(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '--';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
}

function formatDownloadSource(src?: string | null): string {
  if (!src) return '需手动导入';
  const lower = src.toLowerCase();
  if (lower === 'modelscope') return 'ModelScope 魔搭';
  if (lower === 'huggingface') return 'Hugging Face';
  return src;
}

export const ModelsPage: React.FC = () => {
  const navigate = useNavigate();
  const { models, refreshModels, startDownload } = useModelStore();
  const { probeBackend, storagePaths, runtime } = useSettingsStore();
  const rvcModelDir = `${storagePaths?.model_root || runtime.model_root || 'models/downloads'}\\rvc`;
  const [filter, setFilter] = useState<'all' | 'ready' | 'downloadable'>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [showImport, setShowImport] = useState(false);

  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);

  // Separate system/base engine models from user-imported RVC voice models (which belong in 音色库)
  const baseModels = models.filter((m) => !(m.engine === 'rvc' && m.id !== 'rvc-base-assets'));
  const userRvcVoiceCount = models.filter((m) => m.engine === 'rvc' && m.id !== 'rvc-base-assets').length;

  const readyCount = baseModels.filter((m) => m.status === 'ready').length;
  const dlCount = baseModels.filter((m) => m.status !== 'ready' && m.downloadable).length;
  const visible = baseModels.filter((m) => {
    if (filter === 'ready') return m.status === 'ready';
    if (filter === 'downloadable') return m.status !== 'ready' && m.downloadable;
    return true;
  });

  const handleReload = async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshModels(), probeBackend()]);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, overflow: 'hidden' }}>
          <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }}>模型管理</span>
          <span className="slash-sep">/</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            基础推理引擎 · 已安装 {readyCount} / 共 {baseModels.length} 个
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <div className="seg">
            <button
              type="button"
              className={`seg-item ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              全部 ({baseModels.length})
            </button>
            <button
              type="button"
              className={`seg-item ${filter === 'ready' ? 'active' : ''}`}
              onClick={() => setFilter('ready')}
            >
              已安装 ({readyCount})
            </button>
            <button
              type="button"
              className={`seg-item ${filter === 'downloadable' ? 'active' : ''}`}
              onClick={() => setFilter('downloadable')}
            >
              待下载 ({dlCount})
            </button>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 28 }}
            onClick={() => setShowImport(true)}
          >
            <Upload size={13} /> 导入本地模型
          </button>
          <button
            type="button"
            className="btn"
            style={{ height: 28 }}
            disabled={refreshing}
            onClick={() => void handleReload()}
          >
            <RefreshCw size={13} /> 重新扫描
          </button>
        </div>
      </div>

      <div className="scroll-page">
        <div style={{ maxWidth: 1180, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {userRvcVoiceCount > 0 && (
            <div
              className="studio-panel"
              style={{
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                个人导入的 <strong style={{ color: 'var(--text-primary)' }}>{userRvcVoiceCount} 个 RVC 音色模型</strong> 已归类到「音色库」，本页仅管理底层推理引擎与基础权重。
              </span>
              <button
                type="button"
                className="btn"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() => navigate('/voices')}
              >
                前往音色库管理 <ArrowRight size={12} />
              </button>
            </div>
          )}
          {visible.length === 0 ? (
            <div className="studio-panel" style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)' }}>
              {models.length === 0 ? '未检测到后端模型列表，请确认本地后端已启动。' : '当前筛选条件下没有模型。'}
            </div>
          ) : (
            <div className="data-list">
              {visible.map((m) => {
                const isReady = m.status === 'ready';
                const isDownloading = m.status === 'downloading';
                const isError = m.status === 'error';
                const pct = Math.max(0, Math.min(100, Math.round(m.download_progress ?? 0)));
                const sizeBytes = isReady ? m.size_bytes ?? m.download_size_bytes : m.download_size_bytes ?? m.size_bytes;
                const engineColor =
                  m.engine === 'uvr5'
                    ? 'var(--accent-amber)'
                    : m.engine === 'seedvc'
                    ? 'var(--accent-cyan)'
                    : m.engine === 'rvc'
                    ? 'var(--accent-emerald)'
                    : 'var(--accent-violet)';
                const rvcMissingHint =
                  m.engine === 'rvc' && !isReady && !isDownloading && !isError
                    ? m.id === 'rvc-base-assets'
                      ? m.runtime_available === false
                        ? '可一键下载 Hubert + RMVPE；同时需准备 RVC 独立 Python 环境'
                        : '点击右侧一键下载 Hubert + RMVPE 后即可运行 RVC 变声'
                      : m.base_assets_available === false
                      ? '请先一键下载「RVC 基础推理资源」（Hubert + RMVPE）'
                      : m.runtime_available === false
                      ? '缺少 RVC 独立 Python 环境（rvc-python）'
                      : ''
                    : '';

                return (
                  <div key={m.id} className="model-row">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="chip mono" style={{ color: engineColor }}>
                          {m.engine.toUpperCase()}
                        </span>
                        <span style={{ fontSize: 13.5, fontWeight: 600 }}>{m.name}</span>
                        <span className={`model-status-pill ${m.status}`}>
                          {isReady ? (
                            <>
                              <span className="status-dot green" /> 已安装
                            </>
                          ) : isDownloading ? (
                            <>
                              <span className="spin-ring" style={{ width: 10, height: 10, color: 'var(--accent-amber)' }} /> 下载中
                            </>
                          ) : isError ? (
                            <>
                              <span className="status-dot red" /> 下载失败
                            </>
                          ) : (
                            '未完整安装'
                          )}
                        </span>
                        {m.realtime_mode === 'realtime' && (
                          <span className="chip mono" style={{ color: 'var(--accent-emerald)' }}>
                            专用实时
                          </span>
                        )}
                        <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          {m.id}
                        </span>
                      </div>

                      {m.files && m.files.length > 0 && (
                        <div
                          className="mono"
                          style={{
                            fontSize: 11,
                            color: 'var(--text-muted)',
                            marginTop: 6,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={m.files.join(' + ')}
                        >
                          文件：{m.files.join(' + ')}
                        </div>
                      )}

                      {isDownloading && (
                        <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 5 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-secondary)' }}>
                            <span>正在下载模型权重与依赖…</span>
                            <span className="mono" style={{ color: 'var(--accent-amber)' }}>{pct}%</span>
                          </div>
                          <div className="hair-bar" style={{ height: 5 }}>
                            <div
                              className="hair-bar-fill"
                              style={{ width: `${pct}%`, background: 'var(--accent-amber)' }}
                            />
                          </div>
                        </div>
                      )}

                      {rvcMissingHint && (
                        <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--accent-amber)' }}>
                          {rvcMissingHint}
                        </div>
                      )}

                      {isError && m.download_error && (
                        <div style={{ marginTop: 6, fontSize: 11.5, color: '#f0959c', wordBreak: 'break-word' }}>
                          {m.download_error}
                        </div>
                      )}
                    </div>

                    <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span>
                        {isReady ? '体积' : '预计体积'}：{formatBytesHuman(sizeBytes)}
                      </span>
                      <span>采样率：{m.sample_rate ? `${(m.sample_rate / 1000).toFixed(1)} kHz` : '--'}</span>
                      <span style={{ color: m.downloadable ? 'var(--accent-cyan)' : 'var(--text-muted)' }}>
                        来源：{formatDownloadSource(m.download_source)}
                      </span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center' }}>
                      {isReady ? (
                        <span className="chip" style={{ color: 'var(--accent-emerald)' }}>
                          ● 已就绪
                        </span>
                      ) : m.downloadable ? (
                        <button
                          type="button"
                          className={`btn ${isDownloading ? '' : 'btn-primary'}`}
                          disabled={isDownloading}
                          onClick={() => void startDownload(m.id)}
                        >
                          {isDownloading ? (
                            <>
                              <span className="spin-ring" /> 下载中 {pct}%
                            </>
                          ) : isError ? (
                            <>
                              <RefreshCw size={13} /> 重试下载
                            </>
                          ) : (
                            <>
                              <Download size={13} /> 一键下载
                            </>
                          )}
                        </button>
                      ) : m.engine === 'rvc' ? (
                        <button
                          type="button"
                          className="btn"
                          style={{ height: 28, fontSize: 12 }}
                          onClick={() => void openFolderDesktop(rvcModelDir)}
                        >
                          <FolderOpen size={13} /> 打开 RVC 目录
                        </button>
                      ) : (
                        <span className="chip" style={{ color: 'var(--text-muted)' }}>
                          需手动导入
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <ModelImportModal
        open={showImport}
        defaultEngine="uvr5"
        onClose={() => setShowImport(false)}
        onImported={async ({ engine }) => {
          await handleReload();
          if (engine === 'rvc') {
            navigate('/voices');
          }
        }}
      />
    </div>
  );
};
