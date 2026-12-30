export function encodeBufferToWav(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
  origName: string,
  maxDurationSec = 29.8,
): File {
  const sr = buffer.sampleRate;
  const chCount = Math.min(2, buffer.numberOfChannels);
  const sFrame = Math.max(0, Math.min(buffer.length - 1, Math.floor(startSec * sr)));
  const maxEnd = Math.min(buffer.length, sFrame + Math.floor(maxDurationSec * sr));
  const eFrame = Math.max(sFrame + 1, Math.min(maxEnd, Math.floor(endSec * sr)));
  const len = eFrame - sFrame;
  const dataSize = len * chCount * 2;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);

  const writeString = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, chCount, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * chCount * 2, true);
  view.setUint16(32, chCount * 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = Array.from({ length: chCount }, (_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < chCount; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][sFrame + i] || 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  const base = origName.replace(/\.[^.]+$/, '');
  return new File([ab], `${base}_trim.wav`, { type: 'audio/wav' });
}
