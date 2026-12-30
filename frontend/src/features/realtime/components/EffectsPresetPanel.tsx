import React, { useState } from 'react';
import { AlertTriangle, Plug, RefreshCw, Save, Sliders, Trash2 } from 'lucide-react';
import type {
  RealtimeEffectStyle,
  RealtimeEffectsConfig,
  RealtimeVstListResponse,
} from '@/types/api';

export interface RealtimeScenePreset {
  id: string;
  name: string;
  builtin?: boolean;
  effects: RealtimeEffectsConfig;
}

interface EffectsPresetPanelProps {
  effects: RealtimeEffectsConfig;
  effectsActive: boolean;
  presets: RealtimeScenePreset[];
  activePresetId: string;
  vstInfo: RealtimeVstListResponse | null;
  vstError: string | null;
  loadingVst: boolean;
  onUpdateEffects: (patch: Partial<RealtimeEffectsConfig>) => void;
  onSelectPreset: (preset: RealtimeScenePreset) => void;
  onSaveCustomPreset: (name: string) => void;
  onDeleteCustomPreset: (presetId: string) => void;
  onRefreshVst: () => void;
}

const STYLE_OPTIONS: Array<{ value: RealtimeEffectStyle; label: string }> = [
  { value: 'clean', label: '清澈原声' },
  { value: 'electronic', label: '电音 Auto' },
  { value: 'robot', label: '机械音' },
  { value: 'phone', label: '电话窄带' },
];

export const EffectsPresetPanel: React.FC<EffectsPresetPanelProps> = ({
  effects,
  effectsActive,
  presets,
  activePresetId,
  vstInfo,
  vstError,
  loadingVst,
  onUpdateEffects,
  onSelectPreset,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  onRefreshVst,
}) => {
  const [newPresetName, setNewPresetName] = useState('');

  const handleSave = () => {
    const clean = newPresetName.trim();
    if (!clean) return;
    onSaveCustomPreset(clean);
    setNewPresetName('');
  };

  return (
    <div className="studio-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 14 }}>
          <Sliders size={15} color="#38bdf8" /> 实时效果器与场景预设
          {effectsActive && (
            <span className="chip" style={{ fontSize: 10.5, borderColor: 'rgba(52,211,153,0.5)', color: '#6ee7b7' }}>
              已生效
            </span>
          )}
        </span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            className="field-input"
            style={{ width: 130, height: 28, fontSize: 12 }}
            placeholder="保存当前为预设…"
            value={newPresetName}
            onChange={(e) => setNewPresetName(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 28, padding: '0 10px', fontSize: 11.5 }}
            disabled={!newPresetName.trim()}
            onClick={handleSave}
          >
            <Save size={12} /> 保存预设
          </button>
        </div>
      </div>

      {/* Scene presets */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {presets.map((preset) => {
          const active = preset.id === activePresetId;
          return (
            <div key={preset.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
              <button
                type="button"
                className={active ? 'btn btn-accent' : 'btn btn-ghost'}
                style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                onClick={() => onSelectPreset(preset)}
              >
                {preset.name}
              </button>
              {!preset.builtin && (
                <button
                  type="button"
                  className="btn btn-danger-soft"
                  style={{ height: 28, padding: '0 6px' }}
                  title="删除自定义预设"
                  onClick={() => onDeleteCustomPreset(preset.id)}
                >
                  <Trash2 size={11} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Style selector */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>变声风格：</span>
        <div className="seg">
          {STYLE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`seg-item${(effects.style ?? 'clean') === opt.value ? ' active' : ''}`}
              onClick={() => onUpdateEffects({ style: opt.value })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* EQ & FX Sliders */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
        <label className="studio-well" style={{ padding: 10, fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>低频 EQ</span>
            <span className="mono">{(effects.low_db ?? 0).toFixed(1)} dB</span>
          </div>
          <input
            type="range"
            min={-12}
            max={12}
            step={0.5}
            value={effects.low_db ?? 0}
            onChange={(e) => onUpdateEffects({ low_db: Number(e.target.value) })}
          />
        </label>

        <label className="studio-well" style={{ padding: 10, fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>中频 EQ</span>
            <span className="mono">{(effects.mid_db ?? 0).toFixed(1)} dB</span>
          </div>
          <input
            type="range"
            min={-12}
            max={12}
            step={0.5}
            value={effects.mid_db ?? 0}
            onChange={(e) => onUpdateEffects({ mid_db: Number(e.target.value) })}
          />
        </label>

        <label className="studio-well" style={{ padding: 10, fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>高频 EQ</span>
            <span className="mono">{(effects.high_db ?? 0).toFixed(1)} dB</span>
          </div>
          <input
            type="range"
            min={-12}
            max={12}
            step={0.5}
            value={effects.high_db ?? 0}
            onChange={(e) => onUpdateEffects({ high_db: Number(e.target.value) })}
          />
        </label>

        <label className="studio-well" style={{ padding: 10, fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>实时降噪</span>
            <span className="mono">{Math.round((effects.denoise ?? 0) * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={effects.denoise ?? 0}
            onChange={(e) => onUpdateEffects({ denoise: Number(e.target.value) })}
          />
        </label>

        <label className="studio-well" style={{ padding: 10, fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>动态压缩</span>
            <span className="mono">{Math.round((effects.compression ?? 0) * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={effects.compression ?? 0}
            onChange={(e) => onUpdateEffects({ compression: Number(e.target.value) })}
          />
        </label>

        <label className="studio-well" style={{ padding: 10, fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>混响 Reverb</span>
            <span className="mono">{Math.round((effects.reverb ?? 0) * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={effects.reverb ?? 0}
            onChange={(e) => onUpdateEffects({ reverb: Number(e.target.value) })}
          />
        </label>

        <label className="studio-well" style={{ padding: 10, fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>延迟 Delay</span>
            <span className="mono">{Math.round((effects.delay ?? 0) * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={effects.delay ?? 0}
            onChange={(e) => onUpdateEffects({ delay: Number(e.target.value) })}
          />
        </label>

        <label className="studio-well" style={{ padding: 10, fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>空间感 Space</span>
            <span className="mono">{Math.round((effects.space ?? 0) * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={effects.space ?? 0}
            onChange={(e) => onUpdateEffects({ space: Number(e.target.value) })}
          />
        </label>

        <label className="studio-well" style={{ padding: 10, fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>失真 Distortion</span>
            <span className="mono">{Math.round((effects.distortion ?? 0) * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={effects.distortion ?? 0}
            onChange={(e) => onUpdateEffects({ distortion: Number(e.target.value) })}
          />
        </label>
      </div>

      {/* VST3 Chain */}
      <div className="studio-well" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
            <Plug size={14} color="var(--accent-amber)" /> VST3 外部插件宿主
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={Boolean(effects.vst_bypass)}
                onChange={(e) => onUpdateEffects({ vst_bypass: e.target.checked })}
              />
              旁路 VST3
            </label>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
              disabled={loadingVst}
              onClick={onRefreshVst}
            >
              <RefreshCw size={12} /> 扫描插件
            </button>
          </div>
        </div>

        <select
          className="field-select"
          value={effects.vst_id ?? ''}
          disabled={!vstInfo?.available}
          onChange={(e) => onUpdateEffects({ vst_id: e.target.value || null })}
        >
          <option value="">不使用 VST3 插件</option>
          {(vstInfo?.items ?? []).map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>

        {vstInfo && !vstInfo.available && (
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            VST3 宿主不可用：{vstInfo.reason || '后端未检测到 pedalboard 或本机 VST3 插件目录。'}
          </div>
        )}
        {vstError && (
          <div style={{ fontSize: 11.5, color: '#fda4af', display: 'flex', alignItems: 'center', gap: 6 }}>
            <AlertTriangle size={13} /> VST3 运行错误：{vstError}
          </div>
        )}
      </div>
    </div>
  );
};
