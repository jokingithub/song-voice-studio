import type { MixPresetId, SeparationParams } from '@/types/api';

export interface PreparedBatchFile {
  projectId: string;
  sourceArtifactId?: string;
  referenceArtifactId?: string;
  referenceKey?: string;
}

export interface QueuedAudioFile {
  id: string;
  file: File;
  prepared?: PreparedBatchFile;
  uploadError?: string;
}

export interface BatchPipelineConfig {
  // Separation (always runs first)
  sepModelId: string;
  sepPreset: SeparationParams['preset'];
  sepDereverb: boolean;
  sepDenoise: boolean;

  // Optional conversion
  enableConversion: boolean;
  engine: 'rvc' | 'seedvc';
  rvcModelId: string;
  rvcF0Method: 'rmvpe' | 'crepe' | 'harvest' | 'pm';
  rvcUseIndex: boolean;
  rvcIndexRate: number;
  rvcProtect: number;
  seedModelId: string;
  seedSteps: number;
  seedCfgRate: number;
  seedAutoF0: boolean;
  pitchShift: number;

  // Optional mix & export
  enableMix: boolean;
  mixPreset: MixPresetId;
  vocalGainDb: number;
  instrumentalGainDb: number;
  autoLoudness: boolean;
  musicDucking: boolean;
  outFormat: 'wav' | 'mp3';
  outSampleRate: 22050 | 44100 | 48000;
}
