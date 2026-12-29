import React from 'react';
import { Download, RefreshCw, Square, Upload } from 'lucide-react';
import type { ModelItem } from '@/types/api';
import { formatBytesHuman, formatDownloadSource, MODEL_ROLE_COPY } from '../constants';

export interface ModelCatalogRowProps {
  model: ModelItem;
  cancelling: boolean;
  downloadMessage?: string;
  onStartDownload: (modelId: string) => void;
  onCancelDownload: (modelId: string, jobId?: string | null) => void;
  onOpenManualImport: (target: { id: string; name: string }) => void;
}

export const ModelCatalogRow: React.FC<ModelCatalogRowProps> = ({
  model: m,
  cancelling,
  downloadMessage,
  onStartDownload,
  onCancelDownload,
  onOpenManualImport,
}) => {
  const isReady = m.status === 'ready';
  const isDownloading = m.status === 'downloading';
  const isError = m.status === 'error';
  const pct = Math.max(0, Math.min(100, Math.round(m.download_progress ?? 0)));
  const sizeBytes = isReady ? m.size_bytes ?? m.download_size_bytes : m.download_size_bytes ?? m.size_bytes;
  const role = MODEL_ROLE_COPY[m.id];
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
      ? '支持一键下载，若网络较慢也可点击「手动导入」直接拖入 hubert_base.pt 与 rmvpe.pt'
      : '';

  return (
    <div className="model-row">
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>{m.name}</span>
          {role?.badge && (
            <span
              className="chip"
              style={{
                color: role.badgeColor || 'var(--text-secondary)',
                borderColor: role.badgeColor ? undefined : 'var(--border-subtle)',
                fontSize: 10.5,
                padding: '1px 6px',
              }}
            >
              {role.badge}
            </span>
          )}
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
              '未安装'
            )}
          </span>
          <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
            {m.id}
          </span>
        </div>

        {(role?.summary || m.description) && (
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 5, lineHeight: 1.45 }}>
            {role?.summary || m.description}
          </div>
        )}

        {m.files && m.files.length > 0 && (
          <div
            className="mono"
            style={{
              fontSize: 10.5,
              color: 'var(--text-muted)',
              marginTop: 5,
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 11, color: 'var(--text-secondary)' }}>
              <span>
                {downloadMessage || '正在下载模型权重与依赖…'}
                {!cancelling && (
                  <span style={{ color: 'var(--text-muted)', marginLeft: 8 }}>
                    下载慢可随时取消并改用手动导入
                  </span>
                )}
              </span>
              <span className="mono" style={{ color: 'var(--accent-amber)', flexShrink: 0 }}>
                {pct}%
              </span>
            </div>
            <div className="hair-bar" style={{ height: 5 }}>
              <div className="hair-bar-fill" style={{ width: `${pct}%`, background: 'var(--accent-amber)' }} />
            </div>
          </div>
        )}

        {rvcMissingHint && (
          <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--accent-amber)' }}>{rvcMissingHint}</div>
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
        <span style={{ color: m.downloadable ? engineColor : 'var(--text-muted)' }}>
          来源：{formatDownloadSource(m.download_source)}
        </span>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
        {isReady ? (
          <>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
              title="查看或逐个覆盖导入该基础模型文件"
              onClick={() => onOpenManualImport({ id: m.id, name: m.name })}
            >
              <Upload size={12} /> 手动导入
            </button>
            <span className="chip" style={{ color: 'var(--accent-emerald)' }}>
              ● 已就绪
            </span>
          </>
        ) : isDownloading ? (
          <button
            type="button"
            className="btn btn-danger-soft"
            style={{ height: 28, padding: '0 10px', fontSize: 12 }}
            disabled={cancelling}
            title="立即中断当前下载任务，之后可改用手动导入或重试"
            onClick={() => onCancelDownload(m.id, m.download_job_id)}
          >
            {cancelling ? (
              <>
                <span className="spin-ring" /> 取消中…
              </>
            ) : (
              <>
                <Square size={11} /> 取消下载
              </>
            )}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn"
              style={{ height: 28, padding: '0 10px', fontSize: 12 }}
              title="逐个文件手动导入，无需手动找文件夹"
              onClick={() => onOpenManualImport({ id: m.id, name: m.name })}
            >
              <Upload size={12} /> 手动导入
            </button>
            {m.downloadable && (
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 28, fontSize: 12 }}
                onClick={() => onStartDownload(m.id)}
              >
                {isError ? (
                  <>
                    <RefreshCw size={12} /> 重试
                  </>
                ) : (
                  <>
                    <Download size={12} /> 一键下载
                  </>
                )}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
};
