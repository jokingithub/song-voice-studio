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
    setErrorMsg('');
    setUploading(false);
  }, [open, defaultEngine]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploading) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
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

  const handleSubmit = async () => {
    if (!modelFile) {
      setErrorMsg(engine === 'rvc' ? '请先选择 .pth 模型文件或包含 .pth 的 .zip 压缩包' : '请先选择 .onnx 或 .ckpt 模型文件');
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
    >
      <div className="crop-dialog" style={{ width: 'min(540px, 100%)' }} role="dialog" aria-modal="true">
        <div className="crop-header">
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>
              {engine === 'rvc' ? '导入本地 RVC 音色模型' : '导入本地 UVR5 分离模型'}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
              {engine === 'rvc'
                ? '支持直接拖入 .pth + 可选 .index，或直接上传包含两者的 .zip 压缩包'
                : '支持导入 .onnx 或 .ckpt + .yaml 分离权重，自动归档到模型目录'}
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
                  className={`seg-item ${engine === 'rvc' ? 'active' : ''}`}
                  onClick={() => {
                    setEngine('rvc');
                    setModelFile(null);
                    setAuxFile(null);
                    setErrorMsg('');
                  }}
                >
                  RVC 音色模型（.pth / .zip）
                </button>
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
                padding: '14px 14px',
                borderStyle: 'dashed',
                borderColor: modelFile ? 'var(--accent-amber)' : 'var(--border-medium)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                cursor: 'pointer',
              }}
              onClick={() => mainInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const files = Array.from(e.dataTransfer.files || []);
                const mainF = files.find((f) =>
                  engine === 'rvc' ? /\.(pth|zip)$/i.test(f.name) : /\.(onnx|ckpt)$/i.test(f.name),
                );
                const auxF = files.find((f) =>
                  engine === 'rvc' ? /\.index$/i.test(f.name) : /\.ya?ml$/i.test(f.name),
                );
                if (mainF) handlePickMain(mainF);
                if (auxF) setAuxFile(auxF);
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {modelFile ? modelFile.name : engine === 'rvc' ? '点击选择或拖入 .pth / .zip（支持同时拖入 .index）' : '点击选择或拖入 .onnx / .ckpt'}
                </div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                  {modelFile ? `${(modelFile.size / 1024 / 1024).toFixed(1)} MB` : '导入后自动归档到 models/downloads 对应子目录'}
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
                {engine === 'rvc' ? '配套索引文件（选填：.index，可提升音色相似度）' : '配套配置文件（必填：.yaml）'}
              </div>
              <div
                className="studio-well"
                style={{
                  padding: '9px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  cursor: 'pointer',
                }}
                onClick={() => auxInputRef.current?.click()}
              >
                <span style={{ fontSize: 12, color: auxFile ? 'var(--text-primary)' : 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {auxFile ? `${auxFile.name} (${(auxFile.size / 1024 / 1024).toFixed(1)} MB)` : engine === 'rvc' ? '点击选择配套 .index 文件（可留空）' : '点击选择配套 .yaml 文件'}
                </span>
                <span className="chip">{auxFile ? '已选择' : '选择文件'}</span>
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
