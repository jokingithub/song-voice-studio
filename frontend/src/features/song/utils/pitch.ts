/**
 * Whole octaves shift vocal register without changing the song's musical key,
 * so the backing track stays at original pitch by default.
 */
export function backingShift(pitch: number): number {
  return pitch % 12 === 0 ? 0 : pitch;
}

export function pitchLabel(pitch: number): string {
  if (!pitch) return '原调';
  return `${pitch > 0 ? '+' : ''}${pitch} 半音`;
}

export function resolveBackingPitch(
  hasConvertedVocal: boolean,
  renderedPitch: number,
  backingOverride: number | null,
): number {
  if (!hasConvertedVocal) return 0;
  return backingOverride ?? backingShift(renderedPitch);
}

export function hasPitchWarning(
  renderedPitch: number,
  backingPitch: number,
  autoF0Adjust?: boolean,
): boolean {
  return Boolean(autoF0Adjust) || (renderedPitch - backingPitch) % 12 !== 0;
}
