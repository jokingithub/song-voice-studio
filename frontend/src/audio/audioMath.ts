export function formatTimeSec(sec: number, tenth = false): string {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60)
    .toString()
    .padStart(2, '0');
  const r = Math.floor(s % 60)
    .toString()
    .padStart(2, '0');
  return tenth ? `${m}:${r}.${Math.floor((s % 1) * 10)}` : `${m}:${r}`;
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function rmsToDb(rms: number, floorDb = -60): number {
  return Math.max(floorDb, Math.min(0, 20 * Math.log10(Math.max(rms, 1e-6))));
}

export function bufferRms(buffer: AudioBuffer): number {
  let power = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) {
      power += samples[i] * samples[i];
    }
  }
  const count = buffer.length * buffer.numberOfChannels;
  return count > 0 ? Math.sqrt(power / count) : 0;
}
