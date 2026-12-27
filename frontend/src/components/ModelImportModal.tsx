import React, { useEffect, useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import { studioApi } from '@/api/client';
import type { ModelItem } from '@/types/api';

interface ModelImportModalProps {
  open: boolean;
  defaultEngine?: 'rvc' | 'uvr5';
  lockEngine?: boolean;
  onClose: () => void;
  onImported: (result: { engine: 'rvc' | 'uvr5'; model: ModelItem | null; displayName: string }) => void | Promise<void>;
}

export const ModelImportModal: React.FC<ModelImportModalProps> = ({
  open,
  defaultEngine = 'rvc',
  lockEngine = false,
  onClose,
  onImported,
}) => {
  const [engine, setEngine] = useState<'rvc' | 'uvr5'>(defaultEngine);
  const [name, setName] = useState('');
  const [modelFile, setModelFile] = useState<File | null>(null);
  const [auxFile, setAuxFile] = useState<File | null>(null);
  const [dragZone, setDragZone] = useState<'none' | 'main' | 'aux' | 'modal'>('none');
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const mainInputRef = useRef<HTMLInputElement | null>(null);
  const auxInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setEngine(defaultEngine);
    setName('');
    setModelFile(null);
    setAuxFile(null);
    setDragZone('none');
    setErrorMsg('');
    setUploading(false);
  }, [open, defaultEngine]);

  // Prevent browser from opening/navigating to dropped files anywhere while modal is open
  useEffect(() => {
    if (!open) return;
    const preventWindowDrop = (e: DragEvent) => {
      e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploading) onClose();
    };
    window.addEventListener('dragover', preventWindowDrop);
    window.addEventListener('drop', preventWindowDrop);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('dragover', preventWindowDrop);
      window.removeEventListener('drop', preventWindowDrop);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, uploading, onClose]);

  if (!open) return null;

  const isZip = Boolean(modelFile && modelFile.name.toLowerCase().endsWith('.zip'));
  const isCkpt = Boolean(modelFile && modelFile.name.toLowerCase().endsWith('.ckpt'));

  const handlePickMain = (file: File | null) => {
    setErrorMsg('');
    setModelFile(file);
    if (file && !name.trim()) {
      setName(file.name.replace(/\.(pth|zip|onnx|ckpt)$/i, ''));
    }
    if (file && file.name.toLowerCase().endsWith('.zip')) {
      setAuxFile(null);
    }
  };

  const handleDroppedFiles = (fileList: FileList | null) => {
    setDragZone('none');
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    let matchedAny = false;

    for (const f of files) {
      const lower = f.name.toLowerCase();
      if (engine === 'rvc') {
        if (lower.endsWith('.pth') || lower.endsWith('.zip')) {
          handlePickMain(f);
          matchedAny = true;
        } else if (lower.endsWith('.index')) {
          setErrorMsg('');
          setAuxFile(f);
          matchedAny = true;
        }
      } else {
        if (lower.endsWith('.onnx') || lower.endsWith('.ckpt')) {
          handlePickMain(f);
          matchedAny = true;
        } else if (lower.endsWith('.yaml') || lower.endsWith('.yml')) {
          setErrorMsg('');
          setAuxFile(f);
          matchedAny = true;
        }
      }
    }

    if (!matchedAny) {
      setErrorMsg(
        engine === 'rvc'
          ? '未识别到有效文件，请拖入 .pth、.index 或包含它们的 .zip 文件'
          : '未识别到有效文件，请拖入 .onnx、.ckpt 或配套 .yaml 文件',
      );
    }
  };

  const handleSubmit = async () => {
    if (!modelFile) {
      setErrorMsg(engine === 'rvc' ? '请先选择或拖入 .pth 模型文件或包含 .pth 的 .zip 压缩包' : '请先选择或拖入 .onnx 或 .ckpt 模型文件');
      return;
    }
    if (engine === 'uvr5' && isCkpt && !auxFile) {
      setErrorMsg('导入 .ckpt 格式的 UVR5 模型时，需要同时选择配套的 .yaml 配置文件');
      return;
    }
    setUploading(true);
    setErrorMsg('');
    try {
      const res = await studioApi.importLocalModel({
        engine,
        name: name.trim() || undefined,
        modelFile,
        auxFile: isZip ? null : auxFile,
      });
      await onImported({
        engine,
        model: res.model,
        displayName: name.trim() || res.model?.name || modelFile.name.replace(/\.[^.]+$/, ''),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '导入模型失败');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className="crop-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !uploading) onClose();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (dragZone === 'none') setDragZone('modal');
      }}
      onDragLeave={(e) => {
        if (e.target === e.currentTarget) setDragZone('none');
      }}
      onDrop={(e) => {
        e.preventDefault();
        handleDroppedFiles(e.dataTransfer.files);
      }}
    >
      <div
        className="crop-dialog"
        style={{
          width: 'min(540px, 100%)',
          borderColor: dragZone !== 'none' ? 'var(--accent-amber)' : undefined,
        }}
        role="dialog"
        aria-modal="true"
      >
        <div className="crop-header">
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>
              {engine === 'rvc' ? '导入本地 RVC 音色模型' : '导入本地 UVR5 分离模型'}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
              {engine === 'rvc'
                ? '可逐个拖入 .pth 与 .index 到弹窗任意位置，或直接拖入 .zip 压缩包'
                : '可逐个拖入 .onnx 或 .ckpt 与配套 .yaml 配置文件，自动归档到模型目录'}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 26, padding: '0 7px' }}
            disabled={uploading}
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={14} />
          </button>
        </div>

        <div className="crop-body" style={{ gap: 12 }}>
          {!lockEngine && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>模型类型</span>
              <div className="seg">
                <button
                  type="button"
                  className={`seg-item ${engine === 'uvr5' ? 'active' : ''}`}
                  onClick={() => {
                    setEngine('uvr5');
                    setModelFile(null);
                    setAuxFile(null);
                    setErrorMsg('');
                  }}
                >
                  UVR5 分离模型（.onnx / .ckpt）
                </button>
                <button
                  type="button"
                  className={`seg-item ${engine === 'rvc' ? 'active' : ''}`}
                  onClick={() => {
                    setEngine('rvc');
                    setModelFile(null);
                    setAuxFile(null);
                    setErrorMsg('');
                  }}
                >
                  RVC 音色模型（归入音色库）
                </button>
              </div>
            </div>
          )}

          {/* Main model dropzone */}
          <div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
              {engine === 'rvc' ? '主模型文件（必填：.pth 或 .zip）' : '主模型文件（必填：.onnx 或 .ckpt）'}
            </div>
            <div
              className="studio-well"
              style={{
                padding: '13px 14px',
                borderStyle: 'dashed',
                borderColor:
                  dragZone === 'main'
                    ? 'var(--accent-amber)'
                    : modelFile
                    ? 'rgba(74, 222, 128, 0.55)'
                    : 'var(--border-medium)',
                background: dragZone === 'main' ? 'rgba(217, 155, 67, 0.08)' : undefined,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                cursor: 'pointer',
                transition: 'border-color 0.12s, background 0.12s',
              }}
              onClick={() => mainInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragZone('main');
              }}
              onDragLeave={(e) => {
                e.stopPropagation();
                setDragZone('modal');
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleDroppedFiles(e.dataTransfer.files);
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {modelFile
                    ? modelFile.name
                    : engine === 'rvc'
                    ? '点击选择或拖入 .pth / .zip'
                    : '点击选择或拖入 .onnx / .ckpt'}
                </div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                  {modelFile
                    ? `${(modelFile.size / 1024 / 1024).toFixed(1)} MB · 已就绪`
                    : engine === 'rvc'
                    ? '可单独先拖入 .pth，再拖入 .index'
                    : '导入后自动归档到 models/downloads/uvr5'}
                </div>
              </div>
              <span className="btn" style={{ height: 26, fontSize: 11.5, pointerEvents: 'none' }}>
                <Upload size={12} /> 选择文件
              </span>
            </div>
            <input
              ref={mainInputRef}
              type="file"
              accept={engine === 'rvc' ? '.pth,.zip' : '.onnx,.ckpt'}
              style={{ display: 'none' }}
              onChange={(e) => {
                handlePickMain(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />
          </div>

          {/* Optional Aux file (.index for RVC .pth, or .yaml for UVR5 .ckpt) */}
          {!isZip && (engine === 'rvc' || isCkpt) && (
            <div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
                {engine === 'rvc' ? '配套索引文件（选填：.index，支持直接拖入）' : '配套配置文件（必填：.yaml，支持直接拖入）'}
              </div>
              <div
                className="studio-well"
                style={{
                  padding: '10px 12px',
                  borderStyle: 'dashed',
                  borderColor:
                    dragZone === 'aux'
                      ? 'var(--accent-amber)'
                      : auxFile
                      ? 'rgba(74, 222, 128, 0.55)'
                      : 'var(--border-medium)',
                  background: dragZone === 'aux' ? 'rgba(217, 155, 67, 0.08)' : undefined,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  cursor: 'pointer',
                  transition: 'border-color 0.12s, background 0.12s',
                }}
                onClick={() => auxInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDragZone('aux');
                }}
                onDragLeave={(e) => {
                  e.stopPropagation();
                  setDragZone('modal');
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleDroppedFiles(e.dataTransfer.files);
                }}
              >
                <span
                  style={{
                    fontSize: 12,
                    color: auxFile ? 'var(--text-primary)' : 'var(--text-muted)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {auxFile
                    ? `${auxFile.name} (${(auxFile.size / 1024 / 1024).toFixed(1)} MB)`
                    : engine === 'rvc'
                    ? '拖入或点击选择配套 .index 文件（可留空）'
                    : '拖入或点击选择配套 .yaml 文件'}
                </span>
                <span className="chip">{auxFile ? '已选择' : '拖入 / 选择'}</span>
              </div>
              <input
                ref={auxInputRef}
                type="file"
                accept={engine === 'rvc' ? '.index' : '.yaml,.yml'}
                style={{ display: 'none' }}
                onChange={(e) => {
                  setAuxFile(e.target.files?.[0] ?? null);
                  e.target.value = '';
                }}
              />
            </div>
          )}

          {engine === 'rvc' && (
            <div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>音色显示名称（选填）</div>
              <input
                className="field-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="默认使用模型文件名，例如：质感女声_v2"
              />
            </div>
          )}

          {errorMsg && (
            <div
              className="studio-panel"
              style={{ padding: '9px 12px', borderColor: 'rgba(224,108,117,0.45)', color: '#f0959c', fontSize: 12 }}
            >
              {errorMsg}
            </div>
          )}
        </div>

        <div className="crop-footer" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" disabled={uploading} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={uploading || !modelFile}
            onClick={() => void handleSubmit()}
          >
            {uploading ? (
              <>
                <span className="spin-ring" /> 正在导入…
              </>
            ) : (
              <>
                <Upload size={13} /> 开始导入
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
