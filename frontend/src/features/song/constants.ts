import type { MixPresetItem } from '@/types/api';
import type { StepId, TrackStateMap } from './types';

export const SONG_STATUS_CN: Record<string, string> = {
  draft: '草稿',
  separated: '已分离',
  converted: '已变声',
  mixed: '已混音',
  completed: '已完成',
  running: '处理中',
  failed: '失败',
};

export const WORKFLOW_STEPS: ReadonlyArray<readonly [StepId, string]> = [
  [1, '导入原唱'],
  [2, '分离人声'],
  [3, '选择音色'],
  [4, '对比试听'],
  [5, '混音导出'],
];

export const DEFAULT_MIX_PRESETS: MixPresetItem[] = [
  {
    id: 'standard',
    name: '标准',
    description: '只按人声和音乐音量混合',
    defaults: { auto_balance: false, music_ducking: false, ducking_db: 0, clarity: 0, naturalness: 0 },
  },
  {
    id: 'natural',
    name: '自然融合',
    description: '自动平衡音量，让音乐在人声出现时稍微退后',
    defaults: { auto_balance: true, music_ducking: true, ducking_db: 1, clarity: 0.25, naturalness: 0.3 },
  },
  {
    id: 'clear',
    name: '人声清楚',
    description: '让人声更容易听清',
    defaults: { auto_balance: true, music_ducking: true, ducking_db: 5.0, clarity: 0.65, naturalness: 0.15 },
  },
  {
    id: 'soft',
    name: '柔和',
    description: '让人声更柔和，保留更多音乐氛围',
    defaults: { auto_balance: true, music_ducking: true, ducking_db: 3.0, clarity: 0.25, naturalness: 0.45 },
  },
];

export const INITIAL_TRACK_STATES: TrackStateMap = {
  source: { solo: false, mute: false },
  vocals: { solo: false, mute: false },
  inst: { solo: false, mute: false },
  converted: { solo: false, mute: false },
  mix: { solo: false, mute: false },
};
