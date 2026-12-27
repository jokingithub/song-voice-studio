import { create } from 'zustand';
import type { ModelItem, RvcRuntimeStatus, VoiceProfile } from '@/types/api';
import { MOCK_MODELS, MOCK_VOICES } from '@/data/mockStudioData';
import { studioApi } from '@/api/client';

interface ModelState {
  models: ModelItem[];
  voices: VoiceProfile[];
  cancellingIds: Record<string, boolean>;
  downloadMessages: Record<string, string>;
  rvcRuntime: RvcRuntimeStatus | null;
  rvcRuntimeCancelling: boolean;
  refreshModels: () => Promise<void>;
  refreshRvcRuntime: () => Promise<void>;
  startRvcRuntimeInstall: () => Promise<void>;
  cancelRvcRuntimeInstall: () => Promise<void>;
  startDownload: (modelId: string) => Promise<void>;
  cancelDownload: (modelId: string, jobId?: string | null) => Promise<void>;
  toggleLoadModel: (modelId: string) => void;
  deleteModel: (modelId: string) => void;
  addVoice: (voice: VoiceProfile) => void;
  deleteVoice: (voiceId: string) => void;
}

const activePollTokens = new Map<string, string>();
let rvcRuntimePollingToken = 0;

export const useModelStore = create<ModelState>((set, get) => {
  const pollRvcRuntime = async (token: number) => {
    try {
      while (rvcRuntimePollingToken === token) {
        const status = await studioApi.getRvcRuntimeStatus();
        if (rvcRuntimePollingToken !== token) return;
        if (!status) {
          await new Promise((resolve) => window.setTimeout(resolve, 1500));
          continue;
        }
        set({ rvcRuntime: status });
        if (status.status !== 'installing') {
          if (status.status === 'ready') {
            const models = await studioApi.listModelCatalog();
            if (models) set({ models });
          }
          return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
      }
    } catch {
      // ignore transient network errors during poll
    }
  };

  const pollDownloadJob = async (modelId: string, jobId: string) => {
    activePollTokens.set(modelId, jobId);
    try {
      let current = await studioApi.getModelDownload(jobId);
      while (current.status === 'downloading') {
        if (activePollTokens.get(modelId) !== jobId) return;
        set((s) => ({
          models: s.models.map((m) =>
            m.id === modelId
              ? {
                  ...m,
                  status: 'downloading',
                  download_job_id: jobId,
                  download_progress: current.progress,
                  download_error: null,
                }
              : m
          ),
          downloadMessages: current.message
            ? { ...s.downloadMessages, [modelId]: current.message }
            : s.downloadMessages,
        }));
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
        if (activePollTokens.get(modelId) !== jobId) return;
        current = await studioApi.getModelDownload(jobId);
      }

      if (activePollTokens.get(modelId) !== jobId) return;
      activePollTokens.delete(modelId);

      if (current.status === 'cancelled') {
        const models = await studioApi.listModelCatalog();
        if (models) set({ models });
        return;
      }

      if (current.status === 'error') {
        set((s) => ({
          models: s.models.map((m) =>
            m.id === modelId
              ? {
                  ...m,
                  status: 'error',
                  download_progress: current.progress,
                  download_error: current.error,
                }
              : m
          ),
        }));
        return;
      }

      const models = await studioApi.listModelCatalog();
      if (models) set({ models });
    } catch (error) {
      if (activePollTokens.get(modelId) !== jobId) return;
      activePollTokens.delete(modelId);
      set((s) => ({
        models: s.models.map((m) =>
          m.id === modelId
            ? {
                ...m,
                status: 'error',
                download_error: error instanceof Error ? error.message : '模型下载失败',
              }
            : m
        ),
      }));
    }
  };

  return {
    models: MOCK_MODELS,
    voices: MOCK_VOICES,
    cancellingIds: {},
    downloadMessages: {},
    rvcRuntime: null,
    rvcRuntimeCancelling: false,
    refreshRvcRuntime: async () => {
      const status = await studioApi.getRvcRuntimeStatus();
      if (!status) return;
      set({ rvcRuntime: status });
      if (status.status === 'installing') {
        rvcRuntimePollingToken += 1;
        void pollRvcRuntime(rvcRuntimePollingToken);
      }
    },
    startRvcRuntimeInstall: async () => {
      set((s) => ({
        rvcRuntime: {
          ...(s.rvcRuntime ?? { installed: false, progress: 0 }),
          installed: false,
          status: 'installing',
          progress: Math.max(2, s.rvcRuntime?.progress ?? 0),
          message: '正在准备创建 RVC 独立 Python 环境...',
          error: null,
        },
      }));
      try {
        const status = await studioApi.startRvcRuntimeInstall();
        set({ rvcRuntime: status });
        if (status.status === 'installing') {
          rvcRuntimePollingToken += 1;
          void pollRvcRuntime(rvcRuntimePollingToken);
        } else if (status.status === 'ready') {
          const models = await studioApi.listModelCatalog();
          if (models) set({ models });
        }
      } catch (error) {
        set((s) => ({
          rvcRuntime: {
            ...(s.rvcRuntime ?? { installed: false, progress: 0 }),
            installed: false,
            status: 'error',
            progress: 0,
            error: error instanceof Error ? error.message : '启动安装失败',
          },
        }));
      }
    },
    cancelRvcRuntimeInstall: async () => {
      rvcRuntimePollingToken += 1;
      set({ rvcRuntimeCancelling: true });
      try {
        const status = await studioApi.cancelRvcRuntimeInstall();
        set({ rvcRuntime: status });
      } finally {
        set({ rvcRuntimeCancelling: false });
      }
    },
    refreshModels: async () => {
      const modelsPromise = studioApi.listModelCatalog().then((models) => {
        if (!models) return;
        set({ models });
        for (const m of models) {
          if (m.status === 'downloading' && m.download_job_id && !activePollTokens.has(m.id)) {
            void pollDownloadJob(m.id, m.download_job_id);
          }
        }
      });
      const runtimePromise = studioApi.getRvcRuntimeStatus().then((runtimeStatus) => {
        if (!runtimeStatus) return;
        set({ rvcRuntime: runtimeStatus });
        if (runtimeStatus.status === 'installing') {
          rvcRuntimePollingToken += 1;
          void pollRvcRuntime(rvcRuntimePollingToken);
        }
      });
      await Promise.allSettled([modelsPromise, runtimePromise]);
    },
    startDownload: async (modelId) => {
      set((s) => ({
        models: s.models.map((m) =>
          m.id === modelId ? { ...m, status: 'downloading', download_progress: 0, download_error: null } : m
        ),
        downloadMessages: { ...s.downloadMessages, [modelId]: '正在准备下载模型...' },
      }));
      try {
        const job = await studioApi.startModelDownload(modelId);
        if (job.status === 'completed') {
          const models = await studioApi.listModelCatalog();
          if (models) set({ models });
          return;
        }
        set((s) => ({
          models: s.models.map((m) =>
            m.id === modelId
              ? { ...m, status: 'downloading', download_job_id: job.id, download_progress: job.progress }
              : m
          ),
        }));
        await pollDownloadJob(modelId, job.id);
      } catch (error) {
        set((s) => ({
          models: s.models.map((m) =>
            m.id === modelId
              ? { ...m, status: 'error', download_error: error instanceof Error ? error.message : '模型下载失败' }
              : m
          ),
        }));
      }
    },
    cancelDownload: async (modelId, jobId) => {
      activePollTokens.delete(modelId);
      set((s) => ({
        cancellingIds: { ...s.cancellingIds, [modelId]: true },
        downloadMessages: { ...s.downloadMessages, [modelId]: '正在取消下载...' },
      }));
      try {
        const currentModel = get().models.find((m) => m.id === modelId);
        await studioApi.cancelModelDownload(modelId, jobId ?? currentModel?.download_job_id);
        const models = await studioApi.listModelCatalog();
        if (models) {
          set({ models });
        } else {
          set((s) => ({
            models: s.models.map((m) =>
              m.id === modelId
                ? { ...m, status: 'available', download_job_id: null, download_progress: 0, download_error: null }
                : m
            ),
          }));
        }
      } catch (error) {
        set((s) => ({
          models: s.models.map((m) =>
            m.id === modelId
              ? {
                  ...m,
                  download_error: error instanceof Error ? error.message : '取消下载失败',
                }
              : m
          ),
        }));
      } finally {
        set((s) => {
          const next = { ...s.cancellingIds };
          delete next[modelId];
          const nextMsg = { ...s.downloadMessages };
          delete nextMsg[modelId];
          return { cancellingIds: next, downloadMessages: nextMsg };
        });
      }
    },
    toggleLoadModel: (modelId) =>
      set((s) => ({
        models: s.models.map((m) => (m.id === modelId ? { ...m, loaded: !m.loaded } : m)),
      })),
    deleteModel: (modelId) =>
      set((s) => ({
        models: s.models.map((m) =>
          m.id === modelId
            ? { ...m, status: 'available', loaded: false, sha256_verified: false, download_progress: 0 }
            : m
        ),
      })),
    addVoice: (voice) => set((s) => ({ voices: [voice, ...s.voices] })),
    deleteVoice: (voiceId) => set((s) => ({ voices: s.voices.filter((v) => v.id !== voiceId) })),
  };
});
