export type TtsMode = 'zero_shot' | 'cross_lingual' | 'instruct';

export interface TtsTakeItem {
  id: string;
  filename: string;
  mode: TtsMode;
  text: string;
  speed: number;
  downloadUrl: string;
  createdAt: string;
}

export interface ReferenceCropState {
  buffer: AudioBuffer;
  filename: string;
  startSec: number;
  endSec: number;
}
