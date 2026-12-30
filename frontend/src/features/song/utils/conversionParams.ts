import type {
  ConversionPreviewRequestPayload,
  ConversionRequestPayload,
  ConversionSettings,
  MixSettings,
  ModelItem,
} from '@/types/api';
import type { ConversionFormState, MixingFormState, SnippetLengthSec } from '../types';
import { backingShift, pitchLabel } from './pitch';

export interface BuildConversionParamsInput {
  form: ConversionFormState;
  vocalArtifactId: string;
  referenceArtifactId?: string;
  selectedRvcModel?: ModelItem;
}

export function isPitchEnabled(engine: ConversionFormState['engine'], seedModel: string): boolean {
  return engine === 'rvc' || seedModel === 'seedvc-base-f0';
}

export function buildConversionParams({
  form,
  vocalArtifactId,
  referenceArtifactId,
  selectedRvcModel,
}: BuildConversionParamsInput): ConversionRequestPayload {
  const useRvc = form.engine === 'rvc';
  const useIndex = useRvc && form.rvcUseIndex && Boolean(selectedRvcModel?.index_model_id);
  const pitchEnabled = isPitchEnabled(form.engine, form.seedModel);

  return {
    engine: form.engine,
    vocal_artifact_id: vocalArtifactId,
    voice_model_id: useRvc ? form.rvcModel : form.seedModel,
    reference_artifact_id: useRvc ? null : referenceArtifactId,
    pitch_shift: pitchEnabled ? form.pitchShift : 0,
    f0_condition: !useRvc && pitchEnabled,
    auto_f0_adjust: !useRvc && pitchEnabled && form.autoF0,
    length_adjust: useRvc ? 1 : form.lengthAdjust,
    diffusion_steps: form.stepsCount,
    inference_cfg_rate: form.cfgRate,
    ...(useRvc && {
      index_model_id: useIndex ? selectedRvcModel?.index_model_id : null,
      use_index: useIndex,
      index_rate: useIndex ? form.rvcIndexRate : 0,
      protect: form.rvcProtect,
      f0_method: form.rvcF0Method,
    }),
  };
}

export function toConversionSettings(payload: ConversionRequestPayload): ConversionSettings {
  const { vocal_artifact_id: _omitted, ...rest } = payload;
  return rest;
}

export function toConversionRequestPayload(
  settings: ConversionSettings,
  vocalArtifactId: string,
): ConversionRequestPayload {
  const isRvc = settings.engine === 'rvc';
  return {
    engine: settings.engine,
    vocal_artifact_id: vocalArtifactId,
    voice_model_id: settings.voice_model_id ?? (isRvc ? '' : 'seedvc-base-f0'),
    reference_artifact_id: isRvc ? null : settings.reference_artifact_id ?? null,
    pitch_shift: settings.pitch_shift ?? 0,
    f0_condition: settings.f0_condition ?? (!isRvc && settings.voice_model_id !== 'seedvc-small-wavenet'),
    auto_f0_adjust: settings.auto_f0_adjust ?? false,
    length_adjust: settings.length_adjust ?? 1,
    diffusion_steps: settings.diffusion_steps ?? 30,
    inference_cfg_rate: settings.inference_cfg_rate ?? 0.7,
    ...(isRvc && {
      index_model_id: settings.use_index === false ? null : settings.index_model_id ?? null,
      use_index: settings.use_index ?? Boolean(settings.index_rate),
      index_rate: settings.use_index === false ? 0 : settings.index_rate ?? 0,
      protect: settings.protect ?? 0.33,
      f0_method: settings.f0_method ?? 'rmvpe',
    }),
  };
}

export function toMixSettings(form: MixingFormState, backingPitch: number): MixSettings {
  return {
    preset: form.presetId,
    instrumental_pitch_shift: backingPitch,
    vocal_gain_db: form.vocalDb,
    instrumental_gain_db: form.instDb,
    auto_balance: form.balanceMode !== 'manual',
    music_ducking: form.musicDucking,
    ducking_db: form.duckingDb,
    clarity: form.clarity,
    naturalness: form.naturalness,
    fade_in_ms: form.fadeInMs,
    fade_out_ms: form.fadeOutMs,
    auto_loudness: form.autoLoudness,
    format: form.outFormat,
    sample_rate: form.outSampleRate,
  };
}

export function summarizeConversion(
  settings: ConversionSettings,
  models: ModelItem[] = [],
  referenceNames: Record<string, string> = {},
): string {
  const engineLabel = settings.engine === 'rvc' ? 'RVC' : 'Seed-VC';
  const matchedModel = settings.voice_model_id
    ? models.find((m) => m.id === settings.voice_model_id)?.name ?? settings.voice_model_id
    : '';
  const refLabel =
    settings.engine === 'seedvc' && settings.reference_artifact_id
      ? referenceNames[settings.reference_artifact_id] ??
        `参考 ${settings.reference_artifact_id.slice(0, 6)}`
      : '';
  const pitch = pitchLabel(settings.pitch_shift ?? 0);
  const parts = [engineLabel];
  if (refLabel) parts.push(refLabel);
  else if (matchedModel) parts.push(matchedModel);
  parts.push(pitch);
  return parts.join(' · ');
}

export interface BuildPreviewParamsInput {
  conversionParams: ConversionRequestPayload;
  snipStartSec: number;
  snipLenSec: SnippetLengthSec;
  maxMs: number;
  instrumentalArtifactId?: string;
}

export function buildPreviewParams({
  conversionParams,
  snipStartSec,
  snipLenSec,
  maxMs,
  instrumentalArtifactId,
}: BuildPreviewParamsInput): ConversionPreviewRequestPayload {
  const startMs = Math.min(Math.round(snipStartSec * 1000), Math.max(0, maxMs - snipLenSec * 1000));
  return {
    ...conversionParams,
    segment_start_ms: startMs,
    segment_end_ms: Math.min(maxMs, startMs + snipLenSec * 1000),
    instrumental_artifact_id: instrumentalArtifactId,
    instrumental_pitch_shift: backingShift(conversionParams.pitch_shift),
  };
}

export function serializePreviewKey(previewParams: ConversionPreviewRequestPayload): string {
  return JSON.stringify(previewParams);
}
