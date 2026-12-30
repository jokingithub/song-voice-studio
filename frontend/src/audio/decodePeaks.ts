export interface DecodedAudioPeaks {
  buffer: AudioBuffer;
  peaks: number[];
}

export async function decodePeaks(
  ctx: AudioContext,
  arrayBuffer: ArrayBuffer,
  peakCount = 240,
): Promise<DecodedAudioPeaks> {
  const buffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
  const ch = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / peakCount));
  const peaks: number[] = [];
  let max = 0.005;

  for (let i = 0; i < peakCount; i++) {
    let p = 0;
    const base = i * step;
    const stride = Math.max(1, Math.floor(step / 10));
    for (let j = 0; j < step; j += stride) {
      const v = Math.abs(ch[base + j] || 0);
      if (v > p) p = v;
    }
    peaks.push(p);
    if (p > max) max = p;
  }

  return {
    buffer,
    peaks: peaks.map((v) => Math.max(0.04, v / max)),
  };
}
