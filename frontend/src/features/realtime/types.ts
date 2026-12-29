export type RealtimeEngine = 'seedvc' | 'rvc';
export type RealtimeF0Method = 'rmvpe' | 'crepe' | 'harvest' | 'pm';

export interface RealtimeAudioRuntime {
  context: AudioContext;
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  inputNode: AudioNode;
  muteGain: GainNode;
  outputGain: GainNode;
}

export interface RealtimeParamsState {
  engine: RealtimeEngine;
  blockTime: number;
  crossfade: number;
  rvcContextMs: number;
  diffusionSteps: number;
  maxRefSec: number;
  rvcPitchShift: number;
  rvcIndexRate: number;
  rvcF0Method: RealtimeF0Method;
}
