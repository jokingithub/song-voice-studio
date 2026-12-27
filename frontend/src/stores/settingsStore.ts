import { create } from 'zustand';
import type {
  CleanupPreviewsResponse,
  RuntimeInfo,
  RuntimeMode,
  StoragePathsResponse,
  VoiceEngine,
} from '@/types/api';
import { getRuntimeForMode } from '@/data/mockStudioData';
import { studioApi } from '@/api/client';
import { detectDefaultDesktopApiUrl } from '@/utils/desktopBridge';

interface SettingsState {
  runtimeMode: RuntimeMode;
  runtime: RuntimeInfo;
  backendLive: boolean;
  desktopApiUrl: string;
  cloudApiUrl: string;
  cloudAccessKey: string;
  storagePaths: StoragePathsResponse | null;
  readyModelCount: number;
  totalCatalogCount: number;
  defaultFormat: 'wav' | 'mp3';
  defaultSampleRate: 44100 | 48000;
  defaultEngine: VoiceEngine;
  defaultQuality: 'vocal_quality' | 'fast_preview' | 'karaoke_clean';
  setRuntimeMode: (mode: RuntimeMode) => void;
  probeBackend: () => Promise<void>;
  loadStoragePaths: () => Promise<void>;
  saveStoragePaths: (patch: { runtime_root?: string | null; model_root?: string | null }) => Promise<StoragePathsResponse>;
  cleanupPreviews: () => Promise<CleanupPreviewsResponse>;
  updateSettings: (patch: Partial<SettingsState>) => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  runtimeMode: 'desktop',
  runtime: getRuntimeForMode('desktop'),
  backendLive: false,
  desktopApiUrl: detectDefaultDesktopApiUrl(),
  cloudApiUrl: 'https://gpu.my-studio.example.com',
  cloudAccessKey: '',
  storagePaths: null,
  readyModelCount: 0,
  totalCatalogCount: 0,
  defaultFormat: 'wav',
  defaultSampleRate: 44100,
  defaultEngine: 'seedvc',
  defaultQuality: 'vocal_quality',
  setRuntimeMode: (mode) => {
    const url = mode === 'desktop' ? get().desktopApiUrl : get().cloudApiUrl;
    studioApi.setConfig({ baseUrl: url, accessKey: mode === 'cloud' ? get().cloudAccessKey : '' });
    set({
      runtimeMode: mode,
      runtime: getRuntimeForMode(mode),
      backendLive: false,
    });
    void get().probeBackend();
  },
  probeBackend: async () => {
    const mode = get().runtimeMode;
    const url = mode === 'desktop' ? get().desktopApiUrl : get().cloudApiUrl;
    studioApi.setConfig({ baseUrl: url, accessKey: mode === 'cloud' ? get().cloudAccessKey : '' });
    const [sysRes, catalogRes, pathsRes] = await Promise.all([
      studioApi.getSystem(mode),
      studioApi.listModelCatalog().catch(() => null),
      studioApi.getStoragePaths().catch(() => null),
    ]);
    const baseCatalog = catalogRes ? catalogRes.filter((m) => !(m.engine === 'rvc' && m.id !== 'rvc-base-assets')) : null;
    const readyCount = baseCatalog ? baseCatalog.filter((m) => m.status === 'ready').length : get().readyModelCount;
    const totalCount = baseCatalog ? baseCatalog.length : get().totalCatalogCount;
    set({
      runtime: sysRes.data,
      backendLive: sysRes.live,
      readyModelCount: readyCount,
      totalCatalogCount: totalCount,
      storagePaths: pathsRes ?? get().storagePaths,
    });
  },
  loadStoragePaths: async () => {
    try {
      const paths = await studioApi.getStoragePaths();
      set({ storagePaths: paths });
    } catch {
      // ignore if backend offline
    }
  },
  saveStoragePaths: async (patch) => {
    const updated = await studioApi.updateStoragePaths(patch);
    set({ storagePaths: updated });
    return updated;
  },
  cleanupPreviews: async () => {
    const res = await studioApi.cleanupPreviewCache();
    void get().probeBackend();
    return res;
  },
  updateSettings: (patch) => set((s) => ({ ...s, ...patch })),
}));
