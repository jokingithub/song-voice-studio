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
  runtime.stream.getTracks().forEach((track) => track.stop());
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

export function createOutputAudioScheduler(context: AudioContext, outputGain: GainNode) {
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
      if (nextOutputTime < now || nextOutputTime > now + 0.6) {
        nextOutputTime = now + 0.02;
      }
      bufferSource.start(nextOutputTime);
      nextOutputTime += buffer.duration;
    },
    reset() {
      nextOutputTime = 0;
    },
  };
}
