import React from 'react';
import { RotaryKnob } from '@/components/audio/RotaryKnob';
import type { RealtimeF0Method, RealtimeParamsState } from '../types';

export interface EngineParamsPanelProps {
  params: RealtimeParamsState;
  disabled: boolean;
  enabled?: boolean;
  starting?: boolean;
  rvcPitchSupported?: boolean;
  appliedRvcPitchShift?: number | null;
  onUpdateParams: (patch: Partial<RealtimeParamsState>) => void;
}

function formatSemitones(val: number): string {
  const rounded = Math.round(val);
  return rounded > 0 ? `+${rounded} 半音` : `${rounded} 半音`;
}

export const EngineParamsPanel: React.FC<EngineParamsPanelProps> = ({
  params,
  disabled,
  enabled = false,
  starting = false,
  rvcPitchSupported,
  appliedRvcPitchShift = null,
  onUpdateParams,
}) => {
  const isRvc = params.engine === 'rvc';
  const liveRvcPitchActive = isRvc && enabled && rvcPitchSupported === true;

  // Only disable RVC pitch knob while starting, or while running when realtime pitch is unsupported
  const rvcPitchDisabled =
    isRvc && (starting || (enabled && rvcPitchSupported !== true));

  const rvcPitchDisabledReason = !isRvc
    ? ''
    : starting
      ? '实时会话启动中，模型就绪后可调整音高偏移'
      : enabled && rvcPitchSupported === false
        ? '当前模型不支持 F0 基频，运行中不支持实时调音（已固定 0 半音）'
        : enabled && rvcPitchSupported === undefined
          ? '当前后端版本不支持运行中实时调音，请停止并重启会话后生效'
          : '';

  const displayedRvcPitch =
    isRvc && enabled && rvcPitchSupported === false
      ? appliedRvcPitchShift ?? 0
      : Math.round(params.rvcPitchShift);

  const pitchPendingSync =
    liveRvcPitchActive &&
    appliedRvcPitchShift !== null &&
    appliedRvcPitchShift !== Math.round(params.rvcPitchShift);

  return (
    <>
      <div className="studio-well" style={{ padding: 18, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
        <RotaryKnob
          label="分块时长"
          value={params.blockTime}
          min={80}
          max={400}
          step={20}
          defaultValue={180}
          unit=" ms"
          accent="amber"
          onChange={(blockTime) => onUpdateParams({ blockTime })}
        />
        <RotaryKnob
          label={isRvc ? '上下文窗口' : '交叉淡化'}
          value={isRvc ? params.rvcContextMs : params.crossfade}
          min={isRvc ? 400 : 20}
          max={isRvc ? 1200 : 120}
          step={isRvc ? 100 : 10}
          defaultValue={isRvc ? 800 : 40}
          unit=" ms"
          accent="cyan"
          onChange={(value) => onUpdateParams(isRvc ? { rvcContextMs: value } : { crossfade: value })}
        />
        <RotaryKnob
          label={isRvc ? '音高偏移' : '扩散步数'}
          value={isRvc ? displayedRvcPitch : params.diffusionSteps}
          min={isRvc ? -24 : 4}
          max={isRvc ? 24 : 40}
          step={isRvc ? 1 : 2}
          defaultValue={isRvc ? 0 : 6}
          unit={isRvc ? ' 半音' : ' 步'}
          formatValue={isRvc ? formatSemitones : undefined}
          accent="violet"
          disabled={isRvc ? rvcPitchDisabled : false}
          title={
            isRvc
              ? rvcPitchDisabledReason ||
                (liveRvcPitchActive
                  ? '支持运行中实时调整（−24～+24 半音，下一块生效），双击复位为 0'
                  : '上下拖动调整启动音高偏移（−24～+24 半音），双击复位为 0')
              : undefined
          }
          onChange={(value) =>
            onUpdateParams(isRvc ? { rvcPitchShift: Math.round(value) } : { diffusionSteps: value })
          }
        />
        <RotaryKnob
          label={isRvc ? '索引比例' : '最大参考时长'}
          value={isRvc ? params.rvcIndexRate : params.maxRefSec}
          min={isRvc ? 0 : 1}
          max={isRvc ? 1 : 15}
          step={isRvc ? 0.05 : 1}
          defaultValue={isRvc ? 0.75 : 3}
          unit={isRvc ? '' : ' 秒'}
          formatValue={isRvc ? (value) => value.toFixed(2) : undefined}
          accent="cyan"
          onChange={(value) => onUpdateParams(isRvc ? { rvcIndexRate: value } : { maxRefSec: value })}
        />
      </div>

      {isRvc && (
        <div
          className="studio-well"
          style={{
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            fontSize: 11.5,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--text-secondary)' }}>
              试听提示：0 半音跟随原声基频，声音偏低可试 <span className="mono">+5</span> 或{' '}
              <span className="mono">+7</span> 半音（双击旋钮复位为 0）。
            </span>
            {liveRvcPitchActive && (
              <span
                className="chip mono"
                style={{
                  borderColor: pitchPendingSync ? 'rgba(217,155,67,0.5)' : 'rgba(52,211,153,0.45)',
                  color: pitchPendingSync ? 'var(--accent-amber)' : '#6ee7b7',
                }}
              >
                {pitchPendingSync
                  ? `同步中 · 实际 ${formatSemitones(appliedRvcPitchShift ?? 0)}`
                  : `实时生效 · ${formatSemitones(appliedRvcPitchShift ?? params.rvcPitchShift)}`}
              </span>
            )}
          </div>
          {rvcPitchDisabledReason && (
            <div style={{ color: 'var(--accent-amber)' }}>{rvcPitchDisabledReason}</div>
          )}
        </div>
      )}

      {isRvc && (
        <div className="studio-well" style={{ padding: 12, minWidth: 0 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>RVC 音高提取算法</div>
          <select
            className="field-select"
            value={params.rvcF0Method}
            disabled={disabled}
            onChange={(event) => onUpdateParams({ rvcF0Method: event.target.value as RealtimeF0Method })}
          >
            <option value="rmvpe">RMVPE（推荐）</option>
            <option value="crepe">CREPE</option>
            <option value="harvest">Harvest</option>
            <option value="pm">Parselmouth</option>
          </select>
        </div>
      )}
    </>
  );
};
