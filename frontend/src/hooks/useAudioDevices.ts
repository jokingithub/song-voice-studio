import { useCallback, useEffect, useState } from 'react';

export function useAudioDevices() {
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setInputDevices(devices.filter((device) => device.kind === 'audioinput'));
      setOutputDevices(devices.filter((device) => device.kind === 'audiooutput'));
    } catch {
      // Device enumeration can be unavailable before microphone permission is granted.
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    const handleRefresh = async () => {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (disposed) return;
        setInputDevices(devices.filter((device) => device.kind === 'audioinput'));
        setOutputDevices(devices.filter((device) => device.kind === 'audiooutput'));
      } catch {
        // Ignore enumeration errors before permission grant.
      }
    };

    void handleRefresh();
    navigator.mediaDevices?.addEventListener?.('devicechange', handleRefresh);
    return () => {
      disposed = true;
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleRefresh);
    };
  }, []);

  return {
    inputDevices,
    outputDevices,
    refreshDevices,
  };
}
