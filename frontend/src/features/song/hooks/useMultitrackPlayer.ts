import { useCallback, useEffect, useRef, useState } from 'react';
import { decodePeaks } from '@/audio/decodePeaks';
import { songApi } from '../api';
import { computeMatchedVocalGain } from '../audio/gainMatching';
import type { LiveMixingSettings } from '../audio/liveMixing';
import { MultitrackPlaybackGraph } from '../audio/playbackGraph';
import type { TrackKey } from '../types';

export interface MultitrackBindings {
  durationSec: number;
  backingLoading: boolean;
  liveMixingSettings: LiveMixingSettings;
  onBeforePlay?: () => void;
  onDurationDetected?: (sec: number) => void;
  onError?: (msg: string) => void;
}

export function useMultitrackPlayer() {
  const graphRef = useRef<MultitrackPlaybackGraph | null>(null);
  if (!graphRef.current) {
    graphRef.current = new MultitrackPlaybackGraph();
  }

  const buffersRef = useRef<Partial<Record<TrackKey, AudioBuffer>>>({});
  const bindingsRef = useRef<MultitrackBindings | null>(null);

  const [peaksMap, setPeaksMap] = useState<Partial<Record<TrackKey, number[]>>>({});
  const [matchedGain, setMatchedGain] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);
  const [masterVol, setMasterVol] = useState(1.0);
  const [vu, setVu] = useState<[number, number]>([0.04, 0.04]);

  const loopEnabledRef = useRef(loopEnabled);
  loopEnabledRef.current = loopEnabled;
  const masterVolRef = useRef(masterVol);
  masterVolRef.current = masterVol;

  const stopPlayback = useCallback(() => {
    graphRef.current?.stop();
    setPlaying(false);
    setVu([0.04, 0.04]);
  }, []);

  useEffect(() => {
    return () => {
      graphRef.current?.dispose();
    };
  }, []);

  const clearBuffers = useCallback((keep?: TrackKey[]) => {
    if (!keep || keep.length === 0) {
      buffersRef.current = {};
      setPeaksMap({});
      return;
    }
    const nextBufs: Partial<Record<TrackKey, AudioBuffer>> = {};
    for (const k of keep) {
      if (buffersRef.current[k]) nextBufs[k] = buffersRef.current[k];
    }
    buffersRef.current = nextBufs;
    setPeaksMap((prev) => {
      const nextPeaks: Partial<Record<TrackKey, number[]>> = {};
      for (const k of keep) {
        if (prev[k]) nextPeaks[k] = prev[k];
      }
      return nextPeaks;
    });
  }, []);

  const removeBuffers = useCallback((keys: TrackKey[]) => {
    for (const k of keys) {
      delete buffersRef.current[k];
    }
    setPeaksMap((prev) => {
      const next = { ...prev };
      for (const k of keys) next[k] = undefined;
      return next;
    });
  }, []);

  const decodeArtifactToTrack = useCallback(
    async (artifactId: string, key: TrackKey, pitch = 0, signal?: AbortSignal) => {
      const buffers = buffersRef.current;
      try {
        const res = await fetch(songApi.artifactDownloadUrl(artifactId, pitch), { signal });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.detail || '无法加载音轨，请重新打开项目');
        }
        const ctx = graphRef.current!.ensureContext();
        const { buffer, peaks } = await decodePeaks(ctx, await res.arrayBuffer());
        if (signal?.aborted || buffers !== buffersRef.current) return;
        buffers[key] = buffer;
        setPeaksMap((prev) => ({ ...prev, [key]: peaks }));

        if ((key === 'converted' || key === 'vocals') && buffers.vocals && buffers.converted) {
          setMatchedGain(computeMatchedVocalGain(buffers.vocals, buffers.converted));
        }
        if (key === 'source' && buffer.duration > 0) {
          bindingsRef.current?.onDurationDetected?.(buffer.duration);
        }
      } catch (error) {
        if (!signal?.aborted && buffers === buffersRef.current) {
          bindingsRef.current?.onError?.(error instanceof Error ? error.message : '音轨加载失败');
        }
      }
    },
    [],
  );

  const startPlaybackAt = useCallback(
    (ratio: number) => {
      const bindings = bindingsRef.current;
      if (!bindings) return;
      stopPlayback();
      bindings.onBeforePlay?.();

      const started = graphRef.current!.start(buffersRef.current, {
        ratio,
        durationSec: bindings.durationSec,
        masterVol: masterVolRef.current,
        backingLoading: bindings.backingLoading,
        settings: bindings.liveMixingSettings,
        onTick: (progress, levels) => {
          setPlayProgress(progress);
          setVu(levels);
        },
        onEnd: () => {
          if (loopEnabledRef.current) {
            startPlaybackAt(0);
          } else {
            setPlayProgress(0);
            stopPlayback();
          }
        },
      });
      if (started) {
        setPlaying(true);
      }
    },
    [stopPlayback],
  );

  const togglePlayback = useCallback(() => {
    if (playing) stopPlayback();
    else startPlaybackAt(playProgress);
  }, [playing, playProgress, stopPlayback, startPlaybackAt]);

  return {
    graphRef,
    bindingsRef,
    peaksMap,
    matchedGain,
    setMatchedGain,
    playing,
    loopEnabled,
    setLoopEnabled,
    playProgress,
    setPlayProgress,
    masterVol,
    setMasterVol,
    vu,
    stopPlayback,
    startPlaybackAt,
    togglePlayback,
    clearBuffers,
    removeBuffers,
    decodeArtifactToTrack,
  };
}

export type MultitrackPlayer = ReturnType<typeof useMultitrackPlayer>;

export function useMultitrackBindings(player: MultitrackPlayer, bindings: MultitrackBindings) {
  player.bindingsRef.current = bindings;

  useEffect(() => {
    player.graphRef.current?.updateLiveMix(bindings.liveMixingSettings);
  }, [player.graphRef, bindings.liveMixingSettings]);

  useEffect(() => {
    player.graphRef.current?.updateMasterVolume(player.masterVol);
  }, [player.graphRef, player.masterVol]);

  // Scoped keyboard shortcuts (only active inside opened song workbench)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        player.togglePlayback();
      } else if (e.key === 'l' || e.key === 'L') {
        player.setLoopEnabled((v) => !v);
      } else if (e.code === 'ArrowLeft' && bindings.durationSec > 0) {
        e.preventDefault();
        const nextR = Math.max(0, player.playProgress - 5 / bindings.durationSec);
        player.setPlayProgress(nextR);
        if (player.playing) player.startPlaybackAt(nextR);
      } else if (e.code === 'ArrowRight' && bindings.durationSec > 0) {
        e.preventDefault();
        const nextR = Math.min(0.99, player.playProgress + 5 / bindings.durationSec);
        player.setPlayProgress(nextR);
        if (player.playing) player.startPlaybackAt(nextR);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    bindings.durationSec,
    player.playProgress,
    player.playing,
    player.setLoopEnabled,
    player.setPlayProgress,
    player.startPlaybackAt,
    player.togglePlayback,
  ]);
}
