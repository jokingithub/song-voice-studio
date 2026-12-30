import React, { useRef, useState } from 'react';
import { Bookmark, Play, Trash2, Upload } from 'lucide-react';
import type { ModelItem, Preset, ReferenceVaultItem } from '@/types/api';
import type { BatchPipelineConfig, QueuedAudioFile } from '../types';

export interface BatchQueueEditorProps {
  queuedFiles: QueuedAudioFile[];
  config: BatchPipelineConfig;
  uvrModels: ModelItem[];
  rvcModels: ModelItem[];
  seedModels: ModelItem[];
  vaultRefs: ReferenceVaultItem[];
  presets: Preset[];
  seedRefFile: File | null;
  seedRefVaultId: string;
  submitting: boolean;
  submitStatus: string;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveFile: (id: string) => void;
  onClearFiles: () => void;
  onUpdateConfig: (patch: Partial<BatchPipelineConfig>) => void;
  onSeedRefFileChange: (file: File | null) => void;
  onSeedRefVaultChange: (artifactId: string) => void;
  onApplyPreset: (preset: Preset) => void;
  onSubmit: () => void;
}

export const BatchQueueEditor: React.FC<BatchQueueEditorProps> = ({
  queuedFiles,
  config,
  uvrModels,
  rvcModels,
  seedModels,
  vaultRefs,
  presets,
  seedRefFile,
  seedRefVaultId,
  submitting,
  submitStatus,
  onAddFiles,
  onRemoveFile,
  onClearFiles,
  onUpdateConfig,
  onSeedRefFileChange,
  onSeedRefVaultChange,
  onApplyPreset,
  onSubmit,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const selectedRvc = rvcModels.find((m) => m.id === config.rvcModelId);
  const preparedCount = queuedFiles.filter((item) => Boolean(item.prepared?.sourceArtifactId)).length;
  const hasUploadErrors = queuedFiles.some((item) => Boolean(item.uploadError));

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.15fr)', gap: 16 }}>
      {/* Left: File Queue */}
      <div className="studio-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>待处理音频队列</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
              每首文件自动创建独立歌曲工程并顺序执行（单批 1–100 首）
            </div>
          </div>
          {queuedFiles.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 24, fontSize: 11.5 }}
              disabled={submitting}
              onClick={onClearFiles}
            >
              清空 ({queuedFiles.length})
            </button>
          )}
        </div>

        <div
          className="studio-well"
          style={{
            padding: '18px 14px',
            borderStyle: 'dashed',
            borderColor: dragging ? 'var(--accent-amber)' : 'var(--border-medium)',
            background: dragging ? 'rgba(217,155,67,0.08)' : undefined,
            textAlign: 'center',
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6,
          }}
          onClick={() => {
            if (!submitting) fileInputRef.current?.click();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!submitting) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!submitting && e.dataTransfer.files?.length) onAddFiles(e.dataTransfer.files);
          }}
        >
          <Upload size={18} color="var(--accent-amber)" />
          <div style={{ fontSize: 12.5, fontWeight: 500 }}>点击或拖入多首原唱歌曲</div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            支持 WAV、FLAC、MP3、M4A、OGG、Opus
          </div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".wav,.mp3,.flac,.m4a,.ogg,.opus,audio/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              if (e.target.files?.length) onAddFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>

        {queuedFiles.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 240, overflowY: 'auto' }}>
            {queuedFiles.map((item, idx) => (
              <div
                key={item.id}
                className="studio-well"
                style={{
                  padding: '6px 10px',
                  borderColor: item.uploadError ? 'rgba(224,108,117,0.5)' : undefined,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', width: 22 }}>
                      #{idx + 1}
                    </span>
                    <span
                      style={{
                        fontSize: 12,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={item.file.name}
                    >
                      {item.file.name}
                    </span>
                    {item.prepared?.sourceArtifactId ? (
                      <span className="chip" style={{ fontSize: 10, color: 'var(--accent-emerald)', flexShrink: 0 }}>
                        已上传 · 将复用
                      </span>
                    ) : item.prepared?.projectId ? (
                      <span className="chip" style={{ fontSize: 10, color: 'var(--accent-amber)', flexShrink: 0 }}>
                        已建工程
                      </span>
                    ) : null}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {(item.file.size / 1024 / 1024).toFixed(1)} MB
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ height: 22, padding: '0 5px' }}
                      disabled={submitting}
                      onClick={() => onRemoveFile(item.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                {item.uploadError && (
                  <div style={{ fontSize: 11, color: '#f0959c', paddingLeft: 30, wordBreak: 'break-word' }}>
                    上传失败：{item.uploadError}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Right: Pipeline Configuration */}
      <div className="studio-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>处理流程配置</span>
          {presets.length > 0 && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <Bookmark size={12} />
              <select
                className="field-select"
                style={{ width: 'auto', height: 25, fontSize: 11.5 }}
                defaultValue=""
                onChange={(e) => {
                  const found = presets.find((p) => p.id === e.target.value);
                  if (found) onApplyPreset(found);
                  e.target.value = '';
                }}
              >
                <option value="">套用全局预设…</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* 1. Separation */}
        <div className="studio-well" style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>1. UVR5 人声与伴奏分离（必选）</span>
            <div style={{ display: 'flex', gap: 10, fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={config.sepDereverb}
                  onChange={(e) => onUpdateConfig({ sepDereverb: e.target.checked })}
                />
                去混响
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={config.sepDenoise}
                  onChange={(e) => onUpdateConfig({ sepDenoise: e.target.checked })}
                />
                降噪
              </label>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <select
              className="field-select"
              style={{ height: 28, fontSize: 12 }}
              value={config.sepModelId}
              onChange={(e) => onUpdateConfig({ sepModelId: e.target.value })}
            >
              {uvrModels.length > 0 ? (
                uvrModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))
              ) : (
                <>
                  <option value="bs-roformer">BS-RoFormer</option>
                  <option value="uvr-mdx-net-inst-hq-5">UVR-MDX-NET-Inst_HQ_5</option>
                </>
              )}
            </select>
            <select
              className="field-select"
              style={{ height: 28, fontSize: 12 }}
              value={config.sepPreset}
              onChange={(e) =>
                onUpdateConfig({ sepPreset: e.target.value as BatchPipelineConfig['sepPreset'] })
              }
            >
              <option value="vocal_quality">母带人声</option>
              <option value="fast_preview">极速预览</option>
              <option value="karaoke_clean">纯净伴奏</option>
            </select>
          </div>
        </div>

        {/* 2. Optional Conversion */}
        <div className="studio-well" style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={config.enableConversion}
                onChange={(e) => onUpdateConfig({ enableConversion: e.target.checked })}
              />
              2. 人声变声转换
            </label>
            {config.enableConversion && (
              <div className="seg">
                {(
                  [
                    ['rvc', 'RVC'],
                    ['seedvc', 'Seed-VC'],
                  ] as const
                ).map(([eng, lbl]) => (
                  <button
                    key={eng}
                    type="button"
                    className={`seg-item ${config.engine === eng ? 'active' : ''}`}
                    style={{ height: 20, fontSize: 11 }}
                    onClick={() => onUpdateConfig({ engine: eng })}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}
          </div>

          {config.enableConversion && (
            <>
              {config.engine === 'rvc' ? (
                <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 0.8fr', gap: 8 }}>
                  <select
                    className="field-select"
                    style={{ height: 28, fontSize: 12 }}
                    value={config.rvcModelId}
                    onChange={(e) => onUpdateConfig({ rvcModelId: e.target.value })}
                  >
                    {rvcModels.length > 0 ? (
                      rvcModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))
                    ) : (
                      <option value="">暂无本地 RVC 音色</option>
                    )}
                  </select>
                  <select
                    className="field-select"
                    style={{ height: 28, fontSize: 12 }}
                    value={config.rvcF0Method}
                    onChange={(e) =>
                      onUpdateConfig({ rvcF0Method: e.target.value as BatchPipelineConfig['rvcF0Method'] })
                    }
                  >
                    <option value="rmvpe">RMVPE</option>
                    <option value="crepe">CREPE</option>
                    <option value="harvest">Harvest</option>
                    <option value="pm">PM</option>
                  </select>
                  <select
                    className="field-select"
                    style={{ height: 28, fontSize: 12 }}
                    value={config.pitchShift}
                    onChange={(e) => onUpdateConfig({ pitchShift: Number(e.target.value) })}
                  >
                    {Array.from({ length: 25 }, (_, i) => i - 12).map((s) => (
                      <option key={s} value={s}>
                        {s === 0 ? '原调' : `${s > 0 ? '+' : ''}${s} 半音`}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: 8 }}>
                    <select
                      className="field-select"
                      style={{ height: 28, fontSize: 12 }}
                      value={config.seedModelId}
                      onChange={(e) => onUpdateConfig({ seedModelId: e.target.value })}
                    >
                      {seedModels.length > 0 ? (
                        seedModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))
                      ) : (
                        <>
                          <option value="seedvc-base-f0">Seed-VC Base F0</option>
                          <option value="seedvc-small-wavenet">Seed-VC Small</option>
                        </>
                      )}
                    </select>
                    <select
                      className="field-select"
                      style={{ height: 28, fontSize: 12 }}
                      value={config.pitchShift}
                      onChange={(e) => onUpdateConfig({ pitchShift: Number(e.target.value) })}
                    >
                      {Array.from({ length: 25 }, (_, i) => i - 12).map((s) => (
                        <option key={s} value={s}>
                          {s === 0 ? '原调' : `${s > 0 ? '+' : ''}${s} 半音`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <select
                      className="field-select"
                      style={{ flex: 1, minWidth: 160, height: 27, fontSize: 11.5 }}
                      value={seedRefFile ? '' : seedRefVaultId}
                      onChange={(e) => {
                        onSeedRefFileChange(null);
                        onSeedRefVaultChange(e.target.value);
                      }}
                    >
                      <option value="">{seedRefFile ? `已上传：${seedRefFile.name}` : '从音色库选择参考干声…'}</option>
                      {vaultRefs.map((v) => (
                        <option key={v.artifact_id} value={v.artifact_id}>
                          {v.pinned ? '★ ' : ''}
                          {v.display_name || v.filename}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 27, fontSize: 11.5 }}
                      onClick={() => refInputRef.current?.click()}
                    >
                      <Upload size={11} /> 本地参考
                    </button>
                    <input
                      ref={refInputRef}
                      type="file"
                      accept="audio/*"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        if (f) {
                          onSeedRefFileChange(f);
                          onSeedRefVaultChange('');
                        }
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>
              )}

              {config.engine === 'rvc' && selectedRvc?.index_model_id && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={config.rvcUseIndex}
                    onChange={(e) => onUpdateConfig({ rvcUseIndex: e.target.checked })}
                  />
                  启用配套索引 ({selectedRvc.index_model_id}) · Index Rate {config.rvcIndexRate.toFixed(2)}
                </label>
              )}
            </>
          )}
        </div>

        {/* 3. Optional Mix & Export */}
        <div className="studio-well" style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={config.enableMix}
                onChange={(e) => onUpdateConfig({ enableMix: e.target.checked })}
              />
              3. 自动混音并导出成品
            </label>
            {config.enableMix && (
              <div style={{ display: 'flex', gap: 10, fontSize: 11.5, color: 'var(--text-secondary)' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={config.autoLoudness}
                    onChange={(e) => onUpdateConfig({ autoLoudness: e.target.checked })}
                  />
                  自动响度
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={config.musicDucking}
                    onChange={(e) => onUpdateConfig({ musicDucking: e.target.checked })}
                  />
                  伴奏避让
                </label>
              </div>
            )}
          </div>

          {config.enableMix && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 0.8fr 0.9fr', gap: 8 }}>
              <select
                className="field-select"
                style={{ height: 28, fontSize: 12 }}
                value={config.mixPreset}
                onChange={(e) =>
                  onUpdateConfig({ mixPreset: e.target.value as BatchPipelineConfig['mixPreset'] })
                }
              >
                <option value="natural">自然融合</option>
                <option value="standard">标准混音</option>
                <option value="clear">人声清楚</option>
                <option value="soft">柔和氛围</option>
              </select>
              <select
                className="field-select"
                style={{ height: 28, fontSize: 12 }}
                value={config.outFormat}
                onChange={(e) => onUpdateConfig({ outFormat: e.target.value as 'wav' | 'mp3' })}
              >
                <option value="wav">WAV 无损</option>
                <option value="mp3">MP3</option>
              </select>
              <select
                className="field-select"
                style={{ height: 28, fontSize: 12 }}
                value={config.outSampleRate}
                onChange={(e) =>
                  onUpdateConfig({ outSampleRate: Number(e.target.value) as 22050 | 44100 | 48000 })
                }
              >
                <option value={44100}>44.1 kHz</option>
                <option value={48000}>48.0 kHz</option>
                <option value={22050}>22.05 kHz</option>
              </select>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginTop: 'auto' }}>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {submitStatus ||
              `已选 ${queuedFiles.length} 首${preparedCount > 0 ? `（${preparedCount} 首已上传将复用）` : ''} · 流程：分离${config.enableConversion ? ' → 变声' : ''}${config.enableMix ? ' → 混音导出' : ''}`}
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={submitting || queuedFiles.length === 0}
            onClick={onSubmit}
          >
            {submitting ? (
              <>
                <span className="spin-ring" /> 提交中…
              </>
            ) : (
              <>
                <Play size={13} /> {hasUploadErrors || preparedCount > 0 ? '重试批量提交' : '开始批量处理'}（{queuedFiles.length} 首）
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
