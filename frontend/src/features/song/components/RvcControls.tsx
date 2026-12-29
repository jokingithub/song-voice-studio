import React from 'react';
import { FolderOpen, Upload } from 'lucide-react';
import { RotaryKnob } from '@/components/audio/RotaryKnob';
import type { ModelItem } from '@/types/api';
import { openFolderDesktop } from '@/utils/desktopBridge';
import type { ConversionFormState, RvcF0Method } from '../types';

export interface RvcControlsProps {
  form: ConversionFormState;
  rvcModels: ModelItem[];
  selectedRvcModel?: ModelItem;
  rvcRuntimeOk: boolean;
  rvcBaseAssetsOk: boolean;
  rvcModelDir: string;
  onUpdateForm: (patch: Partial<ConversionFormState>) => void;
  onOpenModelsPage: () => void;
  onOpenImportModal: () => void;
}

export const RvcControls: React.FC<RvcControlsProps> = ({
  form,
  rvcModels,
  selectedRvcModel,
  rvcRuntimeOk,
  rvcBaseAssetsOk,
  rvcModelDir,
  onUpdateForm,
  onOpenModelsPage,
  onOpenImportModal,
}) => {
  return (
    <>
      <div
        className="studio-panel"
        style={{
          padding: '10px 13px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          borderColor: !rvcRuntimeOk || !rvcBaseAssetsOk ? 'rgba(217,155,67,0.4)' : 'var(--border-subtle)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
          <span className={`status-dot ${rvcRuntimeOk && rvcBaseAssetsOk && rvcModels.length > 0 ? 'green' : ''}`} />
          {!rvcBaseAssetsOk ? (
            <span style={{ color: 'var(--accent-amber)' }}>
              缺少 RVC 基础推理资源（Hubert + RMVPE），请先在「模型管理」一键下载或手动导入
            </span>
          ) : !rvcRuntimeOk ? (
            <span style={{ color: '#f0959c' }}>
              未检测到 RVC 独立 Python 环境（rvc-python），可前往「模型管理」一键安装
            </span>
          ) : rvcModels.length === 0 ? (
            <span style={{ color: 'var(--text-secondary)' }}>
              RVC 引擎已就绪，将个人 <span className="mono">.pth / .index</span> 音色放入目录后刷新即可使用
            </span>
          ) : (
            <span style={{ color: 'var(--text-secondary)' }}>
              RVC 引擎已就绪 · 检测到 {rvcModels.length} 个本地音色模型
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {(!rvcBaseAssetsOk || !rvcRuntimeOk) && (
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
              onClick={onOpenModelsPage}
            >
              {!rvcRuntimeOk ? '前往一键安装环境' : '前往补齐基础资源'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
            onClick={onOpenImportModal}
          >
            <Upload size={12} /> 导入 .pth / .zip
          </button>
          <button
            type="button"
            className="btn"
            style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
            onClick={() => void openFolderDesktop(rvcModelDir)}
          >
            <FolderOpen size={12} /> 打开目录
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 10 }}>
        <div className="studio-panel" style={{ padding: '9px 12px' }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>RVC .pth 音色模型</div>
          <select
            className="field-select"
            value={form.rvcModel}
            onChange={(e) => onUpdateForm({ rvcModel: e.target.value })}
          >
            {rvcModels.length > 0 ? (
              rvcModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))
            ) : (
              <option value="">请先把 .pth 模型放入 models/downloads/rvc</option>
            )}
          </select>
        </div>
        <div className="studio-panel" style={{ padding: '9px 12px' }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>F0 基频算法</div>
          <select
            className="field-select"
            value={form.rvcF0Method}
            onChange={(e) => onUpdateForm({ rvcF0Method: e.target.value as RvcF0Method })}
          >
            <option value="rmvpe">RMVPE（歌声推荐）</option>
            <option value="crepe">CREPE（高精度）</option>
            <option value="harvest">Harvest</option>
            <option value="pm">PM</option>
          </select>
        </div>
      </div>

      <div
        className="studio-well"
        style={{ padding: '14px 12px', display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}
      >
        <RotaryKnob
          label="半音升降"
          value={form.pitchShift}
          min={-12}
          max={12}
          step={1}
          unit=" 半音"
          accent="amber"
          onChange={(pitchShift) => onUpdateForm({ pitchShift })}
        />
        <RotaryKnob
          label="Index Rate"
          value={form.rvcIndexRate}
          min={0}
          max={1}
          step={0.05}
          accent="violet"
          formatValue={(v) => v.toFixed(2)}
          onChange={(rvcIndexRate) => onUpdateForm({ rvcIndexRate })}
        />
        <RotaryKnob
          label="清辅音保护"
          value={form.rvcProtect}
          min={0}
          max={0.5}
          step={0.01}
          accent="cyan"
          formatValue={(v) => v.toFixed(2)}
          onChange={(rvcProtect) => onUpdateForm({ rvcProtect })}
        />
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '4px 6px' }}>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 12,
              cursor: selectedRvcModel?.index_model_id ? 'pointer' : 'not-allowed',
              opacity: selectedRvcModel?.index_model_id ? 1 : 0.45,
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(selectedRvcModel?.index_model_id && form.rvcUseIndex)}
              disabled={!selectedRvcModel?.index_model_id}
              onChange={(e) => onUpdateForm({ rvcUseIndex: e.target.checked })}
            />
            <span>{selectedRvcModel?.index_model_id ? (form.rvcUseIndex ? '已启用索引' : '已关闭索引') : '无配套索引'}</span>
          </label>
          <span
            className="mono"
            style={{
              fontSize: 10.5,
              color: 'var(--text-muted)',
              maxWidth: 130,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={selectedRvcModel?.index_model_id ?? '该 .pth 模型未检测到配套 .index 文件'}
          >
            {selectedRvcModel?.index_model_id ? selectedRvcModel.index_model_id : '可选 .index 特征检索'}
          </span>
        </div>
      </div>
    </>
  );
};
