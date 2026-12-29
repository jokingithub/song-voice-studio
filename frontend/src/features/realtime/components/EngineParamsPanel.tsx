import React from 'react';
import { RotaryKnob } from '@/components/audio/RotaryKnob';
import type { RealtimeF0Method, RealtimeParamsState } from '../types';

export interface EngineParamsPanelProps {
  params: RealtimeParamsState;
  disabled: boolean;
  onUpdateParams: (patch: Partial<RealtimeParamsState>) => void;
}

export const EngineParamsPanel: React.FC<EngineParamsPanelProps> = ({
  params,
  disabled,
  onUpdateParams,
}) => {
  const isRvc = params.engine === 'rvc';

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
          value={isRvc ? params.rvcPitchShift : params.diffusionSteps}
          min={isRvc ? -12 : 4}
          max={isRvc ? 12 : 40}
          step={isRvc ? 1 : 2}
          defaultValue={isRvc ? 0 : 6}
          unit={isRvc ? ' 半音' : ' 步'}
          accent="violet"
          onChange={(value) => onUpdateParams(isRvc ? { rvcPitchShift: value } : { diffusionSteps: value })}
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
