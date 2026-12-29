import React from 'react';
import { Download, ExternalLink, FolderOpen, RotateCw, Square } from 'lucide-react';
import type { Batch, BatchStage, BatchStatus } from '@/types/api';
import { openFolderDesktop } from '@/utils/desktopBridge';
import { batchApi } from '../api';

const STATUS_LABEL: Record<BatchStatus, string> = {
  queued: '排队中',
  running: '处理中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

const STAGE_LABEL: Record<BatchStage, string> = {
  separation: '分离',
  conversion: '变声',
  mixing: '混音',
};

export interface BatchRunCardProps {
  batch: Batch;
  runtimeRoot?: string;
  busyAction: string | null;
  onCancelBatch: (batchId: string) => void;
  onCancelItem: (batchId: string, itemId: string) => void;
  onRetryItem: (batchId: string, itemId: string) => void;
  onOpenProject: (projectId: string) => void;
}

export const BatchRunCard: React.FC<BatchRunCardProps> = ({
  batch,
  runtimeRoot,
  busyAction,
  onCancelBatch,
  onCancelItem,
  onRetryItem,
  onOpenProject,
}) => {
  const active = batch.status === 'queued' || batch.status === 'running';
  const doneCount = batch.items.filter((i) => i.status === 'completed').length;
  const failedCount = batch.items.filter((i) => i.status === 'failed').length;
  const created = batch.created_at ? new Date(batch.created_at).toLocaleString('zh-CN') : '';

  const openOutputDir = (relPath: string) => {
    const normalizedRel = relPath.replace(/\//g, '\\');
    const dirPart = normalizedRel.includes('\\')
      ? normalizedRel.slice(0, normalizedRel.lastIndexOf('\\'))
      : '';
    const target = runtimeRoot ? `${runtimeRoot.replace(/[\\/]+$/, '')}\\${dirPart}` : dirPart || relPath;
    void openFolderDesktop(target);
  };

  return (
    <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span
            className={`status-dot ${
              batch.status === 'completed'
                ? 'green'
                : batch.status === 'failed'
                ? 'red'
                : active
                ? 'blue'
                : ''
            }`}
          />
          <span className="mono" style={{ fontSize: 12.5, fontWeight: 600 }}>
            批次 #{batch.id.slice(0, 8)}
          </span>
          <span className="chip">{STATUS_LABEL[batch.status] ?? batch.status}</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
            完成 {doneCount} / {batch.items.length}
            {failedCount > 0 ? ` · 失败 ${failedCount}` : ''}
          </span>
          <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
            {created}
          </span>
        </div>

        {active && (
          <button
            type="button"
            className="btn btn-danger-soft"
            style={{ height: 25, fontSize: 11.5 }}
            disabled={busyAction === `cancel:${batch.id}`}
            onClick={() => onCancelBatch(batch.id)}
          >
            <Square size={10} /> 取消全部未完成项
          </button>
        )}
      </div>

      <div className="data-list">
        {batch.items.map((item) => {
          const itemActive = item.status === 'queued' || item.status === 'running';
          const pct = Math.max(0, Math.min(100, Math.round(item.progress ?? 0)));

          return (
            <div
              key={item.id}
              className="model-row"
              style={{ gridTemplateColumns: 'minmax(0, 1.4fr) minmax(160px, 0.9fr) auto', gap: 12 }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.filename}
                  </span>
                  <span className="chip" style={{ fontSize: 10.5 }}>
                    {STAGE_LABEL[item.stage] ?? item.stage}
                  </span>
                  <span
                    className={`model-status-pill ${
                      item.status === 'completed'
                        ? 'ready'
                        : itemActive
                        ? 'downloading'
                        : item.status === 'failed'
                        ? 'error'
                        : 'available'
                    }`}
                  >
                    {STATUS_LABEL[item.status] ?? item.status}
                  </span>
                </div>

                {item.output_path && (
                  <div
                    className="mono selectable"
                    style={{
                      fontSize: 10.5,
                      color: 'var(--text-muted)',
                      marginTop: 4,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={item.output_path}
                  >
                    输出路径：{item.output_path}
                  </div>
                )}

                {item.error_message && (
                  <div style={{ fontSize: 11.5, color: '#f0959c', marginTop: 4, wordBreak: 'break-word' }}>
                    {item.error_message}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4 }}>
                <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-secondary)' }}>
                  <span>{STAGE_LABEL[item.stage] ?? item.stage}</span>
                  <span>{pct}%</span>
                </div>
                <div className="hair-bar" style={{ height: 4 }}>
                  <div
                    className="hair-bar-fill"
                    style={{
                      width: `${pct}%`,
                      background:
                        item.status === 'completed'
                          ? 'var(--accent-emerald)'
                          : item.status === 'failed'
                          ? '#f0959c'
                          : 'var(--accent-amber)',
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                {itemActive && (
                  <button
                    type="button"
                    className="btn btn-danger-soft"
                    style={{ height: 25, fontSize: 11 }}
                    disabled={busyAction === `cancel:${item.id}`}
                    onClick={() => onCancelItem(batch.id, item.id)}
                  >
                    <Square size={10} /> 取消
                  </button>
                )}

                {item.status === 'failed' && (
                  <button
                    type="button"
                    className="btn btn-accent"
                    style={{ height: 25, fontSize: 11 }}
                    disabled={busyAction === `retry:${item.id}`}
                    onClick={() => onRetryItem(batch.id, item.id)}
                  >
                    <RotateCw size={11} /> 重试
                  </button>
                )}

                {item.output_artifact_id && (
                  <a
                    className="btn btn-primary"
                    style={{ height: 25, fontSize: 11, textDecoration: 'none' }}
                    href={batchApi.artifactDownloadUrl(item.output_artifact_id)}
                    download
                  >
                    <Download size={11} /> 下载
                  </a>
                )}

                {item.output_path && (
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 25, padding: '0 7px', fontSize: 11 }}
                    title="打开输出目录（或复制路径）"
                    onClick={() => openOutputDir(item.output_path!)}
                  >
                    <FolderOpen size={11} />
                  </button>
                )}

                <button
                  type="button"
                  className="btn"
                  style={{ height: 25, fontSize: 11 }}
                  onClick={() => onOpenProject(item.project_id)}
                  title="在歌曲工作台打开该项目，查看或取回其他音轨"
                >
                  <ExternalLink size={11} /> 工程
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
