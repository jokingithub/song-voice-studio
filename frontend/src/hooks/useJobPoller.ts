import { useCallback, useEffect, useRef, useState } from 'react';
import { studioApi } from '@/api/client';
import type { Job } from '@/types/api';

export class PollingAbortedError extends Error {
  constructor() {
    super('POLLING_ABORTED');
    this.name = 'PollingAbortedError';
  }
}

export interface PollJobOptions {
  intervalMs?: number;
  label?: string;
  onUpdate?: (job: Job) => void;
  /** If true, resolves with the cancelled job instead of throwing. */
  resolveOnCancel?: boolean;
}

/**
 * Shared job polling hook.
 * Stops polling on unmount or abortPolling() without cancelling the backend job;
 * backend cancellation only happens when cancelActiveJob() is explicitly called.
 */
export function useJobPoller() {
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const pollTokenRef = useRef(0);
  const activeJobIdRef = useRef<string | null>(null);

  const abortPolling = useCallback(() => {
    pollTokenRef.current += 1;
    activeJobIdRef.current = null;
    setActiveJobId(null);
  }, []);

  useEffect(() => {
    return () => {
      pollTokenRef.current += 1;
      activeJobIdRef.current = null;
    };
  }, []);

  const pollJob = useCallback(async (jobId: string, options: PollJobOptions = {}): Promise<Job> => {
    const { intervalMs = 850, label = '任务', onUpdate, resolveOnCancel = false } = options;
    const token = ++pollTokenRef.current;
    activeJobIdRef.current = jobId;
    setActiveJobId(jobId);

    try {
      while (true) {
        if (pollTokenRef.current !== token) {
          throw new PollingAbortedError();
        }
        const job = await studioApi.getJob(jobId);
        if (pollTokenRef.current !== token) {
          throw new PollingAbortedError();
        }
        onUpdate?.(job);
        if (job.status === 'completed') {
          return job;
        }
        if (job.status === 'cancelled') {
          if (resolveOnCancel) return job;
          throw new Error(job.error_message || job.message || `${label}已取消`);
        }
        if (job.status === 'failed') {
          throw new Error(job.error_message || job.message || `${label}失败`);
        }
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, intervalMs);
        });
      }
    } finally {
      if (pollTokenRef.current === token) {
        activeJobIdRef.current = null;
        setActiveJobId(null);
      }
    }
  }, []);

  const cancelActiveJob = useCallback(async (): Promise<Job | null> => {
    const jobId = activeJobIdRef.current;
    if (!jobId) return null;
    return studioApi.cancelJob(jobId);
  }, []);

  return {
    activeJobId,
    pollJob,
    abortPolling,
    cancelActiveJob,
  };
}
