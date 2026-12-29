import React from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useSettingsStore } from '@/stores/settingsStore';
import { BatchQueueEditor } from '../components/BatchQueueEditor';
import { BatchRunCard } from '../components/BatchRunCard';
import { useBatchCenter } from '../hooks/useBatchCenter';

export const BatchPage: React.FC = () => {
  const navigate = useNavigate();
  const { storagePaths, runtime } = useSettingsStore();
  const batch = useBatchCenter();

  const runtimeRoot = storagePaths?.runtime_root ?? runtime.storage_root;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>批量处理中心</span>
          <span className="slash-sep">/</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            多文件顺序分离、变声与混音导出 · 支持单项取消与失败项独立重试
          </span>
        </div>

        <button
          type="button"
          className="btn"
          style={{ height: 28 }}
          disabled={batch.loadingBatches}
          onClick={() => void batch.loadBatches()}
        >
          <RefreshCw size={13} /> 刷新队列
        </button>
      </div>

      <div className="scroll-page">
        <div style={{ maxWidth: 1240, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {batch.errorMsg && (
            <div
              className="studio-panel"
              style={{
                padding: '10px 14px',
                borderColor: 'rgba(224,108,117,0.45)',
                color: '#f0959c',
                fontSize: 12.5,
              }}
            >
              {batch.errorMsg}
            </div>
          )}

          {batch.noticeMsg && (
            <div
              className="studio-panel"
              style={{
                padding: '10px 14px',
                borderColor: 'rgba(217,155,67,0.45)',
                color: 'var(--accent-amber)',
                fontSize: 12.5,
              }}
            >
              {batch.noticeMsg}
            </div>
          )}

          <BatchQueueEditor
            queuedFiles={batch.queuedFiles}
            config={batch.config}
            uvrModels={batch.uvrModels}
            rvcModels={batch.rvcModels}
            seedModels={batch.seedModels}
            vaultRefs={batch.vaultRefs}
            presets={batch.presets}
            seedRefFile={batch.seedRefFile}
            seedRefVaultId={batch.seedRefVaultId}
            submitting={batch.submitting}
            submitStatus={batch.submitStatus}
            onAddFiles={batch.addFiles}
            onRemoveFile={batch.removeFile}
            onClearFiles={batch.clearFiles}
            onUpdateConfig={batch.updateConfig}
            onSeedRefFileChange={batch.setSeedRefFile}
            onSeedRefVaultChange={batch.setSeedRefVaultId}
            onApplyPreset={batch.applyPreset}
            onSubmit={() => void batch.submitBatch()}
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>最近批量任务（{batch.batches.length}）</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                单项失败不影响后续项目执行，重试自动复用上游有效产物
              </span>
            </div>

            {batch.loadingBatches && batch.batches.length === 0 ? (
              <div className="studio-panel" style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)' }}>
                正在读取批量处理记录…
              </div>
            ) : batch.batches.length === 0 ? (
              <div className="studio-panel" style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)' }}>
                暂无批量处理记录。在上方添加音频文件并配置处理方案即可启动批量队列。
              </div>
            ) : (
              batch.batches.map((b) => (
                <BatchRunCard
                  key={b.id}
                  batch={b}
                  runtimeRoot={runtimeRoot}
                  busyAction={batch.busyBatchAction}
                  onCancelBatch={(id) => void batch.handleCancelBatch(id)}
                  onCancelItem={(bid, iid) => void batch.handleCancelItem(bid, iid)}
                  onRetryItem={(bid, iid) => void batch.handleRetryItem(bid, iid)}
                  onOpenProject={(pid) => navigate(`/projects/${pid}`)}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
