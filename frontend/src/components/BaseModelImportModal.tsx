import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Upload, X } from 'lucide-react';
import { studioApi } from '@/api/client';
import type { BaseModelFilesResponse, BaseModelFileSlot } from '@/types/api';

interface BaseModelImportModalProps {
  modelId: string | null;
  modelName?: string;
  onClose: () => void;
  onUpdated: () => void | Promise<void>;
}

function fmtSize(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '--';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const BaseModelImportModal: React.FC<BaseModelImportModalProps> = ({
  modelId,
  modelName,
  onClose,
  onUpdated,
}) => {
  const [data, setData] = useState<BaseModelFilesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeSlotRef = useRef<string | null>(null);

  const loadFiles = useCallback(async () => {
    if (!modelId) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await studioApi.getBaseModelFiles(modelId);
      setData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '读取模型文件清单失败');
    } finally {
      setLoading(false);
    }
  }, [modelId]);

  useEffect(() => {
    if (!modelId) {
      setData(null);
      setErrorMsg('');
      setNoticeMsg('');
      return;
    }
    void loadFiles();
  }, [modelId, loadFiles]);

  // Prevent browser from opening dropped files anywhere while modal is open
  useEffect(() => {
    if (!modelId) return;
    const prevent = (e: DragEvent) => e.preventDefault();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploadingSlot) onClose();
    };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
      window.removeEventListener('keydown', onKey);
    };
  }, [modelId, uploadingSlot, onClose]);

  if (!modelId) return null;

  const uploadToSlot = async (slot: string, file: File) => {
    setUploadingSlot(slot);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const updated = await studioApi.importBaseModelFile(modelId, slot, file);
      setData(updated);
      setNoticeMsg(`已成功导入 ${file.name} → ${slot}`);
      await onUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '导入文件失败');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleGlobalDrop = async (fileList: FileList | null) => {
    setDragOverSlot(null);
    if (!fileList || fileList.length === 0 || !data || uploadingSlot) return;
    const files = Array.from(fileList);
    let matchedCount = 0;

    for (const f of files) {
      const lower = f.name.toLowerCase();
      const targetSlot = data.files.find(
        (s) => s.filename.toLowerCase() === lower || s.slot.toLowerCase().endsWith('/' + lower),
      );
      if (targetSlot) {
        matchedCount += 1;
        await uploadToSlot(targetSlot.slot, f);
      }
    }

    if (matchedCount === 0) {
      setErrorMsg('未按文件名匹配到所需文件，请直接把文件拖到对应的某一行，或点击对应行的「导入」按钮。');
    }
  };

  const triggerPickForSlot = (slotItem: BaseModelFileSlot) => {
    if (uploadingSlot) return;
    activeSlotRef.current = slotItem.slot;
    const ext = slotItem.filename.includes('.') ? '.' + slotItem.filename.split('.').pop() : '';
    if (fileInputRef.current) {
      fileInputRef.current.accept = ext === '.yml' || ext === '.yaml' ? '.yml,.yaml' : ext || '*';
      fileInputRef.current.click();
    }
  };

  const allReady = Boolean(data && data.total_count > 0 && data.ready_count === data.total_count);

  return (
    <div
      className="crop-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !uploadingSlot) onClose();
      }}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        void handleGlobalDrop(e.dataTransfer.files);
      }}
    >
      <div className="crop-dialog" style={{ width: 'min(640px, 100%)' }} role="dialog" aria-modal="true">
        <div className="crop-header">
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 600 }}>手动导入基础模型 · {data?.name || modelName || modelId}</span>
              {data && (
                <span
                  className="chip mono"
                  style={{ color: allReady ? 'var(--accent-emerald)' : 'var(--accent-amber)' }}
                >
                  {data.ready_count} / {data.total_count} 就绪
                </span>
              )}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
              逐个点击或将对应文件拖入下方槽位，系统会自动放进正确的子目录，无需手动打开文件夹
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 26, padding: '0 7px' }}
            disabled={Boolean(uploadingSlot)}
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={14} />
          </button>
        </div>

        <div className="crop-body" style={{ gap: 10, maxHeight: '64vh', overflowY: 'auto' }}>
          {errorMsg && (
            <div
              className="studio-panel"
              style={{ padding: '8px 12px', borderColor: 'rgba(224,108,117,0.45)', color: '#f0959c', fontSize: 12 }}
            >
              {errorMsg}
            </div>
          )}

          {noticeMsg && (
            <div
              className="studio-panel"
              style={{ padding: '8px 12px', borderColor: 'rgba(74,222,128,0.35)', color: 'var(--accent-emerald)', fontSize: 12 }}
            >
              {noticeMsg}
            </div>
          )}

          {loading && !data ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)', fontSize: 12.5 }}>
              正在读取所需文件清单…
            </div>
          ) : data ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {data.files.map((item) => {
                const isBusy = uploadingSlot === item.slot;
                const isDragOver = dragOverSlot === item.slot;
                return (
                  <div
                    key={item.slot}
                    className="studio-well"
                    style={{
                      padding: '10px 12px',
                      borderStyle: item.exists ? 'solid' : 'dashed',
                      borderColor: isDragOver
                        ? 'var(--accent-amber)'
                        : item.exists
                        ? 'rgba(74, 222, 128, 0.28)'
                        : 'var(--border-medium)',
                      background: isDragOver ? 'rgba(217, 155, 67, 0.08)' : undefined,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      transition: 'border-color 0.12s, background 0.12s',
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOverSlot(item.slot);
                    }}
                    onDragLeave={(e) => {
                      e.stopPropagation();
                      if (dragOverSlot === item.slot) setDragOverSlot(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOverSlot(null);
                      const f = e.dataTransfer.files?.[0];
                      if (f && !uploadingSlot) void uploadToSlot(item.slot, f);
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                        <span className={`status-dot ${item.exists ? 'green' : ''}`} />
                        <span className="mono" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                          {item.filename}
                        </span>
                        <span className="chip" style={{ fontSize: 10.5 }}>
                          {item.label}
                        </span>
                        {item.exists && (
                          <span className="mono" style={{ fontSize: 10.5, color: 'var(--accent-emerald)' }}>
                            {fmtSize(item.size_bytes)}
                          </span>
                        )}
                      </div>
                      {item.slot !== item.filename && (
                        <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 3 }}>
                          目标位置：{item.slot}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className={item.exists ? 'btn' : 'btn btn-primary'}
                      style={{ height: 27, fontSize: 11.5, flexShrink: 0 }}
                      disabled={Boolean(uploadingSlot)}
                      onClick={() => triggerPickForSlot(item)}
                    >
                      {isBusy ? (
                        <>
                          <span className="spin-ring" /> 导入中…
                        </>
                      ) : item.exists ? (
                        <>
                          <CheckCircle2 size={12} color="var(--accent-emerald)" /> 覆盖替换
                        </>
                      ) : (
                        <>
                          <Upload size={12} /> 拖入 / 导入
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}

          <input
            ref={fileInputRef}
            type="file"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              const slot = activeSlotRef.current;
              e.target.value = '';
              if (f && slot) void uploadToSlot(slot, f);
            }}
          />
        </div>

        <div className="crop-footer">
          <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            自动归档：{data?.target_root ?? '--'}
          </span>
          <button type="button" className="btn btn-primary" disabled={Boolean(uploadingSlot)} onClick={onClose}>
            {allReady ? '完成（全部就绪）' : '关闭'}
          </button>
        </div>
      </div>
    </div>
  );
};
