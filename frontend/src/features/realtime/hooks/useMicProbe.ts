import { useCallback, useEffect, useRef, useState } from 'react';
import { rmsToDb } from '@/audio/audioMath';

export interface UseMicProbeOptions {
  selectedInputId: string;
  disabled: boolean;
  gateEnabledRef: React.MutableRefObject<boolean>;
  gateThresholdDbRef: React.MutableRefObject<number>;
  onLevel: (db: number, gateOpen: boolean) => void;
  onError: (msg: string) => void;
}

export function useMicProbe({
  selectedInputId,
  disabled,
  gateEnabledRef,
  gateThresholdDbRef,
  onLevel,
  onError,
}: UseMicProbeOptions) {
  const [probingMic, setProbingMic] = useState(false);
  const probeRef = useRef<{ stream: MediaStream; ctx: AudioContext; timer: number } | null>(null);
  const onLevelRef = useRef(onLevel);
  onLevelRef.current = onLevel;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const stopMicProbe = useCallback(() => {
    const p = probeRef.current;
    probeRef.current = null;
    if (!p) return;
    window.clearInterval(p.timer);
    p.stream.getTracks().forEach((t) => t.stop());
    void p.ctx.close().catch(() => {});
    setProbingMic(false);
    onLevelRef.current(-60, false);
  }, []);

  const startMicProbe = useCallback(async () => {
    if (disabled || probeRef.current) return;
    try {
      const constraints: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (selectedInputId) constraints.deviceId = { exact: selectedInputId };

      const stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
      const ctx = new AudioContext();
      await ctx.resume();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);

      const buf = new Float32Array(analyser.fftSize);
      const timer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
        const db = rmsToDb(Math.sqrt(sumSq / buf.length));
        onLevelRef.current(db, !gateEnabledRef.current || db >= gateThresholdDbRef.current);
      }, 45);

      probeRef.current = { stream, ctx, timer };
      setProbingMic(true);
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : '无法打开麦克风检测电平');
    }
  }, [disabled, gateEnabledRef, gateThresholdDbRef, selectedInputId]);

  useEffect(() => stopMicProbe, [stopMicProbe]);

  return {
    probingMic,
    startMicProbe,
    stopMicProbe,
  };
}
