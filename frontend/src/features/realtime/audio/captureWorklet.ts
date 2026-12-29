import { rmsToDb } from '@/audio/audioMath';

export const REALTIME_INPUT_BUFFER_SIZE = 1024;

export const REALTIME_CAPTURE_WORKLET = `
class RealtimeCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(1024);
    this.offset = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;

    let sourceOffset = 0;
    while (sourceOffset < channel.length) {
      const count = Math.min(channel.length - sourceOffset, this.chunk.length - this.offset);
      this.chunk.set(channel.subarray(sourceOffset, sourceOffset + count), this.offset);
      this.offset += count;
      sourceOffset += count;
      if (this.offset === this.chunk.length) {
        const completed = this.chunk;
        this.chunk = new Float32Array(1024);
        this.offset = 0;
        this.port.postMessage(completed.buffer, [completed.buffer]);
      }
    }
    return true;
  }
}

registerProcessor('song-voice-realtime-capture', RealtimeCaptureProcessor);
`;

export interface InputBlockProcessorOptions {
  sampleRate: number;
  blockTimeMs: number;
  getGateEnabled: () => boolean;
  getGateThresholdDb: () => number;
  getRecording?: () => boolean;
  onMeter: (inputDb: number, vu: [number, number]) => void;
  onGateChange: (open: boolean) => void;
  onBlockReady: (block: Float32Array) => void;
  onSilence: () => void;
}

export function createInputBlockProcessor({
  sampleRate,
  blockTimeMs,
  getGateEnabled,
  getGateThresholdDb,
  getRecording,
  onMeter,
  onGateChange,
  onBlockReady,
  onSilence,
}: InputBlockProcessorOptions) {
  const blockFrames = Math.round((sampleRate * blockTimeMs) / 1000);
  let pending = new Float32Array(blockFrames + REALTIME_INPUT_BUFFER_SIZE);
  let pendingLength = 0;
  let holdBlocks = 0;
  let lastMeterUpdate = 0;

  return (input: Float32Array) => {
    let rawSq = 0;
    let peak = 0;
    for (const sample of input) {
      rawSq += sample * sample;
      peak = Math.max(peak, Math.abs(sample));
    }
    const rawRms = Math.sqrt(rawSq / Math.max(1, input.length));
    const curDb = rmsToDb(rawRms);
    const now = performance.now();
    if (now - lastMeterUpdate >= 50) {
      lastMeterUpdate = now;
      onMeter(curDb, [Math.min(1, peak * 1.8), Math.min(1, peak * 1.6)]);
    }

    if (pendingLength + input.length > pending.length) {
      const expanded = new Float32Array(Math.max(pending.length * 2, pendingLength + input.length));
      expanded.set(pending.subarray(0, pendingLength));
      pending = expanded;
    }
    pending.set(input, pendingLength);
    pendingLength += input.length;

    let offset = 0;
    while (pendingLength - offset >= blockFrames) {
      const block = pending.subarray(offset, offset + blockFrames);
      offset += blockFrames;

      let bSq = 0;
      for (let i = 0; i < block.length; i++) bSq += block[i] * block[i];
      const bDb = rmsToDb(Math.sqrt(bSq / Math.max(1, block.length)));

      const isRecording = Boolean(getRecording?.());

      if (!getGateEnabled() || bDb >= getGateThresholdDb()) {
        holdBlocks = Math.max(1, Math.round(260 / blockTimeMs));
        onGateChange(true);
        onBlockReady(block);
      } else if (holdBlocks > 0) {
        holdBlocks -= 1;
        onGateChange(true);
        if (holdBlocks === 0 && !isRecording) {
          const fadeN = Math.min(block.length, Math.round(sampleRate * 0.04));
          for (let i = 0; i < fadeN; i++) {
            block[block.length - fadeN + i] *= 1 - i / fadeN;
          }
        }
        onBlockReady(block);
      } else if (isRecording) {
        // Keep streaming continuous raw frames while recording so pauses and raw track length are preserved
        onGateChange(false);
        onBlockReady(block);
      } else {
        onGateChange(false);
        onSilence();
      }
    }

    if (offset > 0) {
      pending.copyWithin(0, offset, pendingLength);
      pendingLength -= offset;
    }
  };
}

export async function createCaptureNode(
  context: AudioContext,
  onInput: (samples: Float32Array) => void,
): Promise<AudioNode> {
  if (context.audioWorklet) {
    const workletUrl = URL.createObjectURL(
      new Blob([REALTIME_CAPTURE_WORKLET], { type: 'application/javascript' }),
    );
    try {
      await context.audioWorklet.addModule(workletUrl);
      const workletNode = new AudioWorkletNode(context, 'song-voice-realtime-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer | Float32Array>) => {
        const payload = event.data;
        if (payload instanceof ArrayBuffer) {
          onInput(new Float32Array(payload));
        } else if (payload instanceof Float32Array) {
          onInput(payload);
        }
      };
      return workletNode;
    } catch {
      // Fall back to ScriptProcessorNode below.
    } finally {
      URL.revokeObjectURL(workletUrl);
    }
  }

  const scriptNode = context.createScriptProcessor(REALTIME_INPUT_BUFFER_SIZE, 1, 1);
  scriptNode.onaudioprocess = (event) => {
    onInput(event.inputBuffer.getChannelData(0));
  };
  return scriptNode;
}
