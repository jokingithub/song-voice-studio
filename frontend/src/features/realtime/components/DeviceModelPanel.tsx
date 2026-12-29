import React, { useRef } from 'react';
import { ArrowRight, UploadCloud } from 'lucide-react';
import type { ModelItem, RealtimeCapabilities, ReferenceVaultItem } from '@/types/api';
import type { RealtimeEngine } from '../types';

export interface DeviceModelPanelProps {
  engine: RealtimeEngine;
  enabled: boolean;
  starting: boolean;
  inputDevices: MediaDeviceInfo[];
  outputDevices: MediaDeviceInfo[];
  selectedInputId: string;
  selectedOutputId: string;
  activeModels: ModelItem[];
  selectedModelId: string;
  capabilities: RealtimeCapabilities | null;
  rvcCapabilities: RealtimeCapabilities | null;
  vaultRefs: ReferenceVaultItem[];
  referenceArtifactId: string | null;
  referenceName: string;
  uploadingReference: boolean;
  onSelectInput: (id: string) => void;
  onSelectOutput: (id: string) => void;
  onSelectModel: (id: string) => void;
  onSelectReference: (artifactId: string) => void;
  onUploadReference: (file?: File) => void;
  onOpenRvcModels: () => void;
}

export const DeviceModelPanel: React.FC<DeviceModelPanelProps> = ({
  engine,
  enabled,
  starting,
  inputDevices,
  outputDevices,
  selectedInputId,
  selectedOutputId,
  activeModels,
  selectedModelId,
  capabilities,
  rvcCapabilities,
  vaultRefs,
  referenceArtifactId,
  referenceName,
  uploadingReference,
  onSelectInput,
  onSelectOutput,
  onSelectModel,
  onSelectReference,
  onUploadReference,
  onOpenRvcModels,
}) => {
  const referenceInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 }}>
        <div className="studio-well" style={{ padding: 12, minWidth: 0 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>音频输入设备（麦克风）</div>
          <select
            className="field-select"
            value={selectedInputId}
            onChange={(event) => onSelectInput(event.target.value)}
          >
            <option value="">默认输入设备</option>
            {inputDevices.map((device, index) => (
              <option key={device.deviceId || 'input-' + index} value={device.deviceId}>
                {device.label || '输入设备 ' + (index + 1)}
              </option>
            ))}
          </select>
        </div>

        <div className="studio-well" style={{ padding: 12, minWidth: 0 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>音频输出设备（虚拟麦克风）</div>
          <select
            className="field-select"
            value={selectedOutputId}
            onChange={(event) => onSelectOutput(event.target.value)}
          >
            <option value="">默认输出设备</option>
            {outputDevices.map((device, index) => (
              <option key={device.deviceId || 'output-' + index} value={device.deviceId}>
                {device.label || '输出设备 ' + (index + 1)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="studio-well" style={{ padding: 12, minWidth: 0 }}>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>
          {engine === 'rvc' ? 'RVC 音色模型' : 'Seed-VC 实时模型'}
        </div>
        <select
          className="field-select"
          value={selectedModelId}
          onChange={(event) => onSelectModel(event.target.value)}
          disabled={enabled || starting || activeModels.length === 0}
          style={{ opacity: enabled || starting || activeModels.length === 0 ? 0.65 : 1 }}
        >
          {activeModels.length === 0 ? (
            <option value="">{engine === 'rvc' ? '暂无可用 RVC 音色模型' : '暂无可用实时模型'}</option>
          ) : (
            activeModels.map((model) => {
              const modeLabel = model.realtime_mode === 'experimental_fallback' ? '实验回退' : '实时';
              const rateLabel = model.sample_rate ? ' · ' + model.sample_rate / 1000 + ' kHz' : '';
              return (
                <option key={model.id} value={model.id}>
                  {model.name}
                  {engine === 'seedvc' ? ' · ' + modeLabel + rateLabel : ''}
                </option>
              );
            })
          )}
        </select>
        <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 6 }}>
          {engine === 'rvc'
            ? '实时转换直接使用所选 .pth 音色模型，无需参考音频'
            : '会话启动时会把这里选择的模型 ID 发送给后端'}
        </div>
        {engine === 'rvc' && rvcCapabilities && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              marginTop: 6,
              flexWrap: 'wrap',
            }}
          >
            <span className="mono" style={{ fontSize: 10.5, color: rvcCapabilities.available ? '#34d399' : '#fbbf24' }}>
              {rvcCapabilities.available ? '● RVC 实时引擎已就绪' : rvcCapabilities.reason || 'RVC 实时引擎未就绪'}
            </span>
            {!rvcCapabilities.available && (
              <button
                type="button"
                className="btn"
                style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                onClick={onOpenRvcModels}
              >
                前往模型管理配置 <ArrowRight size={11} />
              </button>
            )}
          </div>
        )}
      </div>

      {engine === 'seedvc' && (
        <div className="studio-well" style={{ padding: 12, minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>目标参考音色（支持直接复用历史音色库）</span>
            {capabilities && (
              <span className="mono" style={{ fontSize: 10.5, color: capabilities.available ? '#34d399' : '#fbbf24' }}>
                {capabilities.available ? `后端就绪 · ${capabilities.model_id ?? capabilities.mode}` : '实时引擎未就绪'}
              </span>
            )}
          </div>
          <select
            className="field-select"
            value={referenceArtifactId ?? ''}
            onChange={(e) => onSelectReference(e.target.value)}
          >
            {vaultRefs.length === 0 ? (
              <option value="">暂无可用参考音色，请先上传一段干声</option>
            ) : (
              vaultRefs.map((item) => {
                const durLabel = item.duration_ms ? `（${(item.duration_ms / 1000).toFixed(1)} 秒）` : '';
                const star = item.pinned ? '★ ' : '';
                return (
                  <option key={item.artifact_id} value={item.artifact_id}>
                    {star}
                    {item.display_name || item.filename}
                    {durLabel}
                  </option>
                );
              })
            )}
          </select>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
            <button
              type="button"
              className="btn"
              onClick={() => referenceInputRef.current?.click()}
              disabled={uploadingReference}
            >
              <UploadCloud size={14} /> {uploadingReference ? '上传中…' : '上传实时参考音频'}
            </button>
            <span
              className="mono"
              style={{
                fontSize: 11,
                color: 'var(--text-muted)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                minWidth: 0,
              }}
              title={referenceName}
            >
              {referenceName}
            </span>
            <input
              ref={referenceInputRef}
              type="file"
              accept="audio/*"
              style={{ display: 'none' }}
              onChange={(event) => {
                onUploadReference(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </div>
        </div>
      )}
    </>
  );
};
