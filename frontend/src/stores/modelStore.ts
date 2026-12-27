import { create } from 'zustand';
import type { ModelItem, VoiceProfile } from '@/types/api';
import { MOCK_MODELS, MOCK_VOICES } from '@/data/mockStudioData';
import { studioApi } from '@/api/client';

interface ModelState {
  models: ModelItem[];
  voices: VoiceProfile[];
  refreshModels: () => Promise<void>;
  startDownload: (modelId: string) => Promise<void>;
  toggleLoadModel: (modelId: string) => void;
  deleteModel: (modelId: string) => void;
  addVoice: (voice: VoiceProfile) => void;
  deleteVoice: (voiceId: string) => void;
}

export const useModelStore = create<ModelState>((set) => ({
  models: MOCK_MODELS,
  voices: MOCK_VOICES,
  refreshModels: async () => {
    const models = await studioApi.listModelCatalog();
    if (models) set({ models });
  },
  startDownload: async (modelId) => {
    set((s) => ({
      models: s.models.map((m) =>
        m.id === modelId ? { ...m, status: 'downloading', download_progress: 0, download_error: null } : m
      ),
    }));
    try {
      const job = await studioApi.startModelDownload(modelId);
      let current = job;
      while (current.status === 'downloading') {
        set((s) => ({
          models: s.models.map((m) =>
            m.id === modelId ? { ...m, status: 'downloading', download_progress: current.progress } : m
          ),
        }));
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
        current = await studioApi.getModelDownload(job.id);
      }
      if (current.status === 'error') {
        set((s) => ({
          models: s.models.map((m) =>
            m.id === modelId
              ? { ...m, status: 'error', download_progress: current.progress, download_error: current.error }
              : m
          ),
        }));
        return;
      }
      const models = await studioApi.listModelCatalog();
      if (models) set({ models });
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
}));
