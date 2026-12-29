import type { RealtimeAudioRuntime } from '../types';

export async function disposeRealtimeAudioRuntime(runtime: RealtimeAudioRuntime | null): Promise<void> {
  if (!runtime) return;
  try {
    runtime.inputNode.disconnect();
    runtime.source.disconnect();
    runtime.muteGain.disconnect();
    runtime.outputGain.disconnect();
  } catch {
    // Ignore disconnect errors during teardown.
  }
  runtime.stream.getTracks().forEach((track) => {
    track.onended = null;
    track.stop();
  });
  if (runtime.context.state !== 'closed') {
    await runtime.context.close().catch(() => {});
  }
}

export async function applyOutputSinkId(context: AudioContext, outputDeviceId: string): Promise<void> {
  if (!outputDeviceId) return;
  const contextWithSink = context as AudioContext & {
    setSinkId?: (sinkId: string) => Promise<void>;
  };
  if (contextWithSink.setSinkId) {
    await contextWithSink.setSinkId(outputDeviceId);
  }
}

export function createOutputAudioScheduler(
  context: AudioContext,
  outputGain: GainNode,
  getBufferMs: () => number = () => 40,
) {
  let nextOutputTime = 0;

  return {
    schedule(audio: Float32Array) {
      if (context.state === 'closed' || audio.length === 0) return;
      const buffer = context.createBuffer(1, audio.length, context.sampleRate);
      buffer.getChannelData(0).set(audio);
      const bufferSource = context.createBufferSource();
      bufferSource.buffer = buffer;
      bufferSource.connect(outputGain);
      const now = context.currentTime;
      const targetBufferSec = Math.max(0.015, Math.min(0.4, getBufferMs() / 1000));
      const maxDriftSec = Math.max(0.6, targetBufferSec + 0.5);
      if (nextOutputTime < now || nextOutputTime > now + maxDriftSec) {
        nextOutputTime = now + targetBufferSec;
      }
      bufferSource.start(nextOutputTime);
      nextOutputTime += buffer.duration;
    },
    reset() {
      nextOutputTime = 0;
    },
  };
}
