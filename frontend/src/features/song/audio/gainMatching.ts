import { bufferRms, dbToLinear } from '@/audio/audioMath';

const MIN_GAIN = dbToLinear(-12);
const MAX_GAIN = dbToLinear(12);

/**
 * Matches converted vocal loudness to the original separated vocal stem,
 * clamped to ±12 dB to avoid extreme gain boosts on quiet stems.
 */
export function computeMatchedVocalGain(
  originalVocals?: AudioBuffer,
  convertedVocals?: AudioBuffer,
): number {
  if (!originalVocals || !convertedVocals) return 1;
  const original = bufferRms(originalVocals);
  const converted = bufferRms(convertedVocals);
  const gain = original > 1e-5 && converted > 1e-7 ? original / converted : 1;
  return Math.min(MAX_GAIN, Math.max(MIN_GAIN, gain));
}
