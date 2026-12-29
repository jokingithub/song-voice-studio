import type { Artifact, MixPresetId, SeparationParams } from '@/types/api';

export type TrackKey = 'source' | 'vocals' | 'inst' | 'converted' | 'mix';
export type StepId = 1 | 2 | 3 | 4 | 5;
export type AbMode = 'source' | 'original' | 'converted' | 'mix_preview';
export type BalanceMode = 'original' | 'preset' | 'manual';
export type ConversionEngine = 'seedvc' | 'rvc';
export type RvcF0Method = 'rmvpe' | 'crepe' | 'harvest' | 'pm';
export type SnippetLengthSec = 5 | 10 | 15;
export type ExportFormat = 'wav' | 'mp3';
export type ExportSampleRate = 22050 | 44100 | 48000;

export interface TrackChannelState {
  solo: boolean;
  mute: boolean;
}

export type TrackStateMap = Record<TrackKey, TrackChannelState>;

export type SongArtifactsMap = Partial<Record<Artifact['kind'], Artifact>>;

export interface ActiveLane {
  key: TrackKey;
  title: string;
  meta: string;
  color: string;
}

export interface SnippetState {
  key: string;
  dry: string;
  mixed: string;
}

export interface SeparationFormState {
  modelId: string;
  preset: SeparationParams['preset'];
  dereverb: boolean;
  denoise: boolean;
}

export interface ConversionFormState {
  engine: ConversionEngine;
  seedModel: string;
  rvcModel: string;
  rvcUseIndex: boolean;
  rvcF0Method: RvcF0Method;
  rvcIndexRate: number;
  rvcProtect: number;
  stepsCount: number;
  pitchShift: number;
  lengthAdjust: number;
  cfgRate: number;
  autoF0: boolean;
}

export interface MixingFormState {
  presetId: MixPresetId;
  liveOptimize: boolean;
  vocalDb: number;
  instDb: number;
  balanceMode: BalanceMode;
  musicDucking: boolean;
  duckingDb: number;
  clarity: number;
  naturalness: number;
  fadeInMs: number;
  fadeOutMs: number;
  autoLoudness: boolean;
  outFormat: ExportFormat;
  outSampleRate: ExportSampleRate;
}
