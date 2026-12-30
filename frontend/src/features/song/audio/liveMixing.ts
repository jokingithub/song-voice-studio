import { dbToLinear } from '@/audio/audioMath';
import type { ActiveLane, StepId, TrackKey, TrackStateMap } from '../types';

export interface LiveMixingSettings {
  step: StepId;
  activeLanes: ActiveLane[];
  tracks: TrackStateMap;
  vocalDb: number;
  instDb: number;
  liveOptimize: boolean;
  musicDucking: boolean;
  duckingDb: number;
  clarity: number;
  naturalness: number;
  matchOriginal: boolean;
  matchedGain: number;
}

export interface DspGainGroups {
  clarityGains: GainNode[];
  room1Gains: GainNode[];
  room2Gains: GainNode[];
}

export function computeTrackEffectiveGain(key: TrackKey, settings: LiveMixingSettings): number {
  const anySolo = settings.activeLanes.some((lane) => settings.tracks[lane.key]?.solo);
  const tr = settings.tracks[key];
  if (anySolo ? !tr.solo : tr.mute) return 0;

  if (
    key === 'converted' &&
    settings.matchOriginal &&
    (settings.step === 4 || (settings.step === 5 && settings.liveOptimize))
  ) {
    return dbToLinear(settings.vocalDb) * settings.matchedGain;
  }
  if (key === 'vocals' || key === 'converted') {
    return dbToLinear(settings.vocalDb);
  }
  if (key === 'inst') {
    const duckFactor =
      settings.step === 5 && settings.liveOptimize && settings.musicDucking
        ? dbToLinear(-settings.duckingDb * 0.45)
        : 1;
    return dbToLinear(settings.instDb) * duckFactor;
  }
  return 1;
}

export function computeLiveDspValues(settings: Pick<LiveMixingSettings, 'step' | 'liveOptimize' | 'clarity' | 'naturalness'>) {
  const activeDsp = settings.step === 5 && settings.liveOptimize;
  return {
    clarityGain: activeDsp ? 0.35 * settings.clarity : 0,
    room1Gain: activeDsp ? 0.045 * settings.naturalness : 0,
    room2Gain: activeDsp ? 0.025 * settings.naturalness : 0,
  };
}

export function applyLiveDspGains(
  ctx: AudioContext,
  dsp: DspGainGroups,
  settings: Pick<LiveMixingSettings, 'step' | 'liveOptimize' | 'clarity' | 'naturalness'>,
): void {
  const now = ctx.currentTime;
  const { clarityGain, room1Gain, room2Gain } = computeLiveDspValues(settings);
  for (const g of dsp.clarityGains) {
    try {
      g.gain.setTargetAtTime(clarityGain, now, 0.02);
    } catch {
      // Ignore disposed node errors.
    }
  }
  for (const g of dsp.room1Gains) {
    try {
      g.gain.setTargetAtTime(room1Gain, now, 0.02);
    } catch {
      // Ignore disposed node errors.
    }
  }
  for (const g of dsp.room2Gains) {
    try {
      g.gain.setTargetAtTime(room2Gain, now, 0.02);
    } catch {
      // Ignore disposed node errors.
    }
  }
}
