import React from 'react';
import { Activity, Trash2 } from 'lucide-react';
import type {
  AnalysisSuggestions,
  Artifact,
  ClipTuning,
  ConversionSettings,
  ModelItem,
  PitchPoint,
  TimelineClip,
  TuningScale,
} from '@/types/api';
import { PitchCurveEditor, midiToNoteName } from './PitchCurveEditor';

const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export interface ClipInspectorProps {
  clip: TimelineClip;
  artifacts: Artifact[];
  rvcModels: ModelItem[];
  referenceArtifacts: Artifact[];
  detectedPitch: PitchPoint[];
  analyzingPitch: boolean;
  disabled?: boolean;
  defaultSuggestions?: AnalysisSuggestions | null;
  onUpdateClip: (patch: Partial<TimelineClip>) => void;
  onDeleteClip: () => void;
  onAnalyzeClipPitch: () => void;
}

export const ClipInspector: React.FC<ClipInspectorProps> = ({
  clip,
  artifacts,
  rvcModels,
  referenceArtifacts,
  detectedPitch,
  analyzingPitch,
  disabled = false,
  defaultSuggestions = null,
  onUpdateClip,
  onDeleteClip,
  onAnalyzeClipPitch,
}) => {
  const conv = clip.conversion ?? null;
  const tuning = clip.tuning ?? null;
  const clipDurationMs = Math.max(1, clip.end_ms - clip.start_ms);

  const toggleConversion = (enabled: boolean) => {
    if (disabled) return;
    if (!enabled) {
      onUpdateClip({ conversion: null });
      return;
    }
    const defaultConv: ConversionSettings =
      rvcModels.length > 0
        ? {
            engine: 'rvc',
            voice_model_id: rvcModels[0].id,
            f0_method: 'rmvpe',
            pitch_shift: defaultSuggestions?.pitch_shift ?? 0,
            use_index: Boolean(rvcModels[0].index_model_id),
            index_model_id: rvcModels[0].index_model_id ?? null,
            index_rate:
              defaultSuggestions?.index_rate ?? (rvcModels[0].index_model_id ? 0.5 : 0),
            protect: defaultSuggestions?.protect ?? 0.33,
          }
        : {
            engine: 'seedvc',
            voice_model_id: 'seedvc-base-f0',
            reference_artifact_id: referenceArtifacts[0]?.id ?? null,
            pitch_shift: defaultSuggestions?.pitch_shift ?? 0,
            f0_condition: true,
            diffusion_steps: 30,
          };
    onUpdateClip({ conversion: defaultConv });
  };

  const updateConv = (patch: Partial<ConversionSettings>) => {
    if (disabled || !conv) return;
    onUpdateClip({ conversion: { ...conv, ...patch } });
  };

  const toggleTuning = (enabled: boolean) => {
    if (disabled) return;
    if (!enabled) {
      onUpdateClip({ tuning: null });
      return;
    }
    const init: ClipTuning = { root: 0, scale: 'major', target_midi: null, strength: 0.85, curve: [] };
    onUpdateClip({ tuning: init });
  };

  const updateTuning = (patch: Partial<ClipTuning>) => {
    if (disabled || !tuning) return;
    onUpdateClip({ tuning: { ...tuning, ...patch } });
  };

  return (
    <div
      className="studio-panel"
      style={{
        padding: 14,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        opacity: disabled ? 0.72 : 1,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600 }}>选中片段属性 · 分段角色变声与 AI 修音</div>
        <button
          type="button"
          className="btn btn-danger-soft"
          style={{ height: 25, fontSize: 11.5 }}
          disabled={disabled}
          onClick={onDeleteClip}
        >
          <Trash2 size={11} /> 删除片段
        </button>
      </div>

      {/* Timing & Gain */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8 }}>
        <div className="studio-well" style={{ padding: '7px 9px', gridColumn: 'span 2' }}>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>源音频素材</div>
          <select
            className="field-select"
            style={{ height: 25, fontSize: 11.5, marginTop: 3 }}
            value={clip.artifact_id}
            disabled={disabled}
            onChange={(e) => {
              const nextId = e.target.value;
              const nextArt = artifacts.find((a) => a.id === nextId);
              const nextDur =
                nextArt?.duration_ms != null && nextArt.duration_ms > 0
                  ? Math.round(nextArt.duration_ms)
                  : Math.max(1, clip.end_ms - clip.start_ms);
              const maxFade = Math.floor(nextDur / 2);
              onUpdateClip({
                artifact_id: nextId,
                start_ms: 0,
                end_ms: nextDur,
                fade_in_ms: Math.min(clip.fade_in_ms ?? 0, maxFade),
                fade_out_ms: Math.min(clip.fade_out_ms ?? 0, maxFade),
              });
            }}
          >
            {artifacts.map((a) => (
              <option key={a.id} value={a.id}>
                [{a.kind}] {a.filename}
                {a.duration_ms != null ? ` (${(a.duration_ms / 1000).toFixed(2)}s)` : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="studio-well" style={{ padding: '7px 9px' }}>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>时间线位置 (ms)</div>
          <input
            type="number"
            min={0}
            step={50}
            className="field-input mono"
            style={{ height: 25, fontSize: 11.5, marginTop: 3 }}
            value={clip.position_ms}
            disabled={disabled}
            onChange={(e) => onUpdateClip({ position_ms: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
          />
        </div>
        <div className="studio-well" style={{ padding: '7px 9px' }}>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>裁剪起点 (ms)</div>
          <input
            type="number"
            min={0}
            step={50}
            className="field-input mono"
            style={{ height: 25, fontSize: 11.5, marginTop: 3 }}
            value={clip.start_ms}
            disabled={disabled}
            onChange={(e) => {
              const nextStart = Math.max(0, Math.round(Number(e.target.value) || 0));
              onUpdateClip({
                start_ms: nextStart,
                end_ms: Math.max(nextStart + 1, clip.end_ms),
              });
            }}
          />
        </div>
        <div className="studio-well" style={{ padding: '7px 9px' }}>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>裁剪终点 (ms)</div>
          <input
            type="number"
            min={clip.start_ms + 1}
            step={50}
            className="field-input mono"
            style={{ height: 25, fontSize: 11.5, marginTop: 3 }}
            value={clip.end_ms}
            disabled={disabled}
            onChange={(e) => {
              const raw = Math.round(Number(e.target.value) || 0);
              onUpdateClip({ end_ms: Math.max(clip.start_ms + 1, raw) });
            }}
          />
        </div>
        <div className="studio-well" style={{ padding: '7px 9px' }}>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>片段增益 / 移调</div>
          <div style={{ display: 'flex', gap: 4, marginTop: 3 }}>
            <input
              type="number"
              min={-24}
              max={24}
              step={0.5}
              title="增益 dB"
              className="field-input mono"
              style={{ height: 25, fontSize: 11.5, width: '50%' }}
              value={clip.gain_db ?? 0}
              disabled={disabled}
              onChange={(e) => onUpdateClip({ gain_db: Number(e.target.value) || 0 })}
            />
            <input
              type="number"
              min={-24}
              max={24}
              step={1}
              title="半音移调"
              className="field-input mono"
              style={{ height: 25, fontSize: 11.5, width: '50%' }}
              value={clip.pitch_shift ?? 0}
              disabled={disabled}
              onChange={(e) => onUpdateClip({ pitch_shift: Number(e.target.value) || 0 })}
            />
          </div>
        </div>
      </div>

      {/* Crossfade */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div className="studio-well" style={{ padding: '7px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>淡入 / 交叉淡化入 (ms)</span>
          <input
            type="number"
            min={0}
            max={10000}
            step={20}
            className="field-input mono"
            style={{ width: 96, height: 24, fontSize: 11.5 }}
            value={clip.fade_in_ms ?? 0}
            disabled={disabled}
            onChange={(e) => onUpdateClip({ fade_in_ms: Math.max(0, Number(e.target.value) || 0) })}
          />
        </div>
        <div className="studio-well" style={{ padding: '7px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>淡出 / 交叉淡化出 (ms)</span>
          <input
            type="number"
            min={0}
            max={10000}
            step={20}
            className="field-input mono"
            style={{ width: 96, height: 24, fontSize: 11.5 }}
            value={clip.fade_out_ms ?? 0}
            disabled={disabled}
            onChange={(e) => onUpdateClip({ fade_out_ms: Math.max(0, Number(e.target.value) || 0) })}
          />
        </div>
      </div>

      {/* Per-clip voice conversion (duet / chorus / harmony) */}
      <div className="studio-well" style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, cursor: disabled ? 'not-allowed' : 'pointer' }}>
            <input
              type="checkbox"
              checked={Boolean(conv)}
              disabled={disabled}
              onChange={(e) => toggleConversion(e.target.checked)}
            />
            为此片段指定独立音色变声（支持双人对唱 / 多人合唱 / 和声）
          </label>
          {conv && (
            <div className="seg">
              {(['rvc', 'seedvc'] as const).map((eng) => (
                <button
                  key={eng}
                  type="button"
                  className={`seg-item ${conv.engine === eng ? 'active' : ''}`}
                  style={{ height: 20, fontSize: 11 }}
                  disabled={disabled}
                  onClick={() =>
                    updateConv(
                      eng === 'rvc'
                        ? { engine: 'rvc', voice_model_id: rvcModels[0]?.id ?? '', reference_artifact_id: null }
                        : {
                            engine: 'seedvc',
                            voice_model_id: 'seedvc-base-f0',
                            reference_artifact_id: referenceArtifacts[0]?.id ?? null,
                            f0_condition: true,
                          },
                    )
                  }
                >
                  {eng === 'rvc' ? 'RVC' : 'Seed-VC'}
                </button>
              ))}
            </div>
          )}
        </div>

        {conv && (
          <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr 0.8fr 0.8fr', gap: 8 }}>
            {conv.engine === 'rvc' ? (
              <select
                className="field-select"
                style={{ height: 26, fontSize: 11.5 }}
                value={conv.voice_model_id ?? ''}
                disabled={disabled}
                onChange={(e) => {
                  const found = rvcModels.find((m) => m.id === e.target.value);
                  updateConv({
                    voice_model_id: e.target.value,
                    index_model_id: found?.index_model_id ?? null,
                    use_index: Boolean(found?.index_model_id),
                  });
                }}
              >
                {rvcModels.length === 0 ? (
                  <option value="">暂无已安装 RVC 音色</option>
                ) : (
                  rvcModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))
                )}
              </select>
            ) : (
              <select
                className="field-select"
                style={{ height: 26, fontSize: 11.5 }}
                value={conv.reference_artifact_id ?? ''}
                disabled={disabled}
                onChange={(e) => updateConv({ reference_artifact_id: e.target.value || null })}
              >
                {referenceArtifacts.length === 0 ? (
                  <option value="">请先向项目上传参考音频</option>
                ) : (
                  referenceArtifacts.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.filename}
                    </option>
                  ))
                )}
              </select>
            )}
            <label style={{ display: 'flex', flexDirection: 'column', fontSize: 10.5, color: 'var(--text-muted)' }}>
              变声移调
              <input
                type="number"
                min={-24}
                max={24}
                className="field-input mono"
                style={{ height: 24, fontSize: 11.5, marginTop: 2 }}
                value={conv.pitch_shift ?? 0}
                disabled={disabled}
                onChange={(e) => updateConv({ pitch_shift: Number(e.target.value) || 0 })}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', fontSize: 10.5, color: 'var(--text-muted)' }}>
              {conv.engine === 'rvc' ? 'Index Rate' : '扩散步数'}
              <input
                type="number"
                step={conv.engine === 'rvc' ? 0.05 : 5}
                className="field-input mono"
                style={{ height: 24, fontSize: 11.5, marginTop: 2 }}
                value={conv.engine === 'rvc' ? conv.index_rate ?? 0.5 : conv.diffusion_steps ?? 30}
                disabled={disabled}
                onChange={(e) =>
                  updateConv(
                    conv.engine === 'rvc'
                      ? { index_rate: Number(e.target.value) || 0 }
                      : { diffusion_steps: Number(e.target.value) || 30 },
                  )
                }
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', fontSize: 10.5, color: 'var(--text-muted)' }}>
              {conv.engine === 'rvc' ? 'Protect' : 'CFG'}
              <input
                type="number"
                step={0.05}
                className="field-input mono"
                style={{ height: 24, fontSize: 11.5, marginTop: 2 }}
                value={conv.engine === 'rvc' ? conv.protect ?? 0.33 : conv.inference_cfg_rate ?? 0.7}
                disabled={disabled}
                onChange={(e) =>
                  updateConv(
                    conv.engine === 'rvc'
                      ? { protect: Number(e.target.value) || 0 }
                      : { inference_cfg_rate: Number(e.target.value) || 0.7 },
                  )
                }
              />
            </label>
          </div>
        )}
      </div>

      {/* AI Auto-Tuning & Pitch Curve */}
      <div className="studio-well" style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, cursor: disabled ? 'not-allowed' : 'pointer' }}>
            <input
              type="checkbox"
              checked={Boolean(tuning)}
              disabled={disabled}
              onChange={(e) => toggleTuning(e.target.checked)}
            />
            AI 自动修音与局部音高曲线编辑
          </label>
          {tuning && (
            <button
              type="button"
              className="btn"
              style={{ height: 24, fontSize: 11.5 }}
              disabled={disabled || analyzingPitch}
              onClick={onAnalyzeClipPitch}
            >
              <Activity size={11} /> {analyzingPitch ? '检测音准中…' : '分析此片段音准偏差'}
            </button>
          )}
        </div>

        {tuning && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', fontSize: 10.5, color: 'var(--text-muted)' }}>
                目标根音
                <select
                  className="field-select"
                  style={{ height: 25, fontSize: 11.5, marginTop: 3 }}
                  value={tuning.root ?? 0}
                  disabled={disabled}
                  onChange={(e) => updateTuning({ root: Number(e.target.value) })}
                >
                  {ROOTS.map((r, idx) => (
                    <option key={r} value={idx}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', fontSize: 10.5, color: 'var(--text-muted)' }}>
                目标调式
                <select
                  className="field-select"
                  style={{ height: 25, fontSize: 11.5, marginTop: 3 }}
                  value={tuning.scale ?? 'major'}
                  disabled={disabled}
                  onChange={(e) => updateTuning({ scale: e.target.value as TuningScale })}
                >
                  <option value="chromatic">半音阶 (Chromatic)</option>
                  <option value="major">大调 (Major)</option>
                  <option value="minor">小调 (Minor)</option>
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', fontSize: 10.5, color: 'var(--text-muted)' }}>
                固定目标音 MIDI（选填）
                <input
                  type="number"
                  min={36}
                  max={96}
                  placeholder="按调式自动"
                  className="field-input mono"
                  style={{ height: 25, fontSize: 11.5, marginTop: 3 }}
                  value={tuning.target_midi ?? ''}
                  disabled={disabled}
                  onChange={(e) =>
                    updateTuning({ target_midi: e.target.value === '' ? null : Number(e.target.value) })
                  }
                />
                {tuning.target_midi != null && (
                  <span className="mono" style={{ fontSize: 10, color: 'var(--accent-amber)' }}>
                    {midiToNoteName(tuning.target_midi)}
                  </span>
                )}
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', fontSize: 10.5, color: 'var(--text-muted)' }}>
                修正强度 ({Math.round((tuning.strength ?? 1) * 100)}%)
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={tuning.strength ?? 1}
                  disabled={disabled}
                  onChange={(e) => updateTuning({ strength: Number(e.target.value) })}
                  style={{ width: '100%', marginTop: 7 }}
                />
              </label>
            </div>

            <PitchCurveEditor
              clipDurationMs={clipDurationMs}
              clipStartMs={clip.start_ms}
              detectedPitch={detectedPitch}
              curve={tuning.curve ?? []}
              onChangeCurve={(curve) => {
                if (!disabled) updateTuning({ curve });
              }}
            />
          </>
        )}
      </div>
    </div>
  );
};
