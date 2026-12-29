import { useCallback, useEffect, useRef, useState } from 'react';
import { studioApi } from '@/api/client';

export function useSingleAudioPlayer() {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const stop = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingId(null);
  }, []);

  useEffect(() => stop, [stop]);

  const togglePlayArtifact = useCallback(
    async (artifactId: string, startSec = 0) => {
      if (playingId === artifactId) {
        stop();
        return;
      }
      stop();
      const audio = new Audio(studioApi.artifactDownloadUrl(artifactId));
      audioRef.current = audio;
      audio.onended = () => {
        if (audioRef.current === audio) stop();
      };
      try {
        if (startSec > 0) {
          await new Promise<void>((resolve) => {
            const done = () => {
              audio.removeEventListener('loadedmetadata', done);
              audio.removeEventListener('error', done);
              resolve();
            };
            if (audio.readyState >= 1) resolve();
            else {
              audio.addEventListener('loadedmetadata', done);
              audio.addEventListener('error', done);
            }
          });
          if (audioRef.current !== audio) return;
          if (Number.isFinite(audio.duration) && startSec < audio.duration) {
            audio.currentTime = startSec;
          }
        }
        await audio.play();
        if (audioRef.current === audio) setPlayingId(artifactId);
      } catch {
        if (audioRef.current === audio) stop();
      }
    },
    [playingId, stop],
  );

  return {
    playingId,
    togglePlayArtifact,
    stop,
  };
}
