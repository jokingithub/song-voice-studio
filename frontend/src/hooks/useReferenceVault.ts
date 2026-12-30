import { useCallback, useEffect, useRef, useState } from 'react';
import { studioApi } from '@/api/client';
import type { ReferenceVaultItem } from '@/types/api';

export interface UseReferenceVaultOptions {
  limitProjects?: number;
  maxDurationMs?: number;
}

export function useReferenceVault(options: UseReferenceVaultOptions = {}) {
  const { limitProjects = 25, maxDurationMs } = options;
  const [items, setItems] = useState<ReferenceVaultItem[]>([]);
  const [loading, setLoading] = useState(true);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      const raw = await studioApi.listReferenceVault(limitProjects);
      if (requestIdRef.current !== reqId) return [];
      const filtered = maxDurationMs
        ? raw.filter((item) => !item.duration_ms || item.duration_ms <= maxDurationMs)
        : raw;
      setItems(filtered);
      return filtered;
    } catch {
      if (requestIdRef.current === reqId) {
        setItems([]);
      }
      return [];
    } finally {
      if (requestIdRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [limitProjects, maxDurationMs]);

  useEffect(() => {
    void reload();
    return () => {
      requestIdRef.current += 1;
    };
  }, [reload]);

  return {
    items,
    loading,
    reload,
  };
}
