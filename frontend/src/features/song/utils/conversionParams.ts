import type {
  ConversionPreviewRequestPayload,
  ConversionRequestPayload,
  ModelItem,
} from '@/types/api';
import type { ConversionFormState, SnippetLengthSec } from '../types';
import { backingShift } from './pitch';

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
