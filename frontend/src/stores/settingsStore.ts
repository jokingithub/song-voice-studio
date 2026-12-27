import { create } from 'zustand';
import type { RuntimeInfo, RuntimeMode, VoiceEngine } from '@/types/api';
import { getRuntimeForMode } from '@/data/mockStudioData';
import { studioApi } from '@/api/client';

interface SettingsState {
  runtimeMode: RuntimeMode;
  runtime: RuntimeInfo;
  backendLive: boolean;
  desktopApiUrl: string;
  cloudApiUrl: string;
  cloudAccessKey: string;
  projectDir: string;
  exportDir: string;
  modelDir: string;
  cacheDir: string;
  defaultFormat: 'wav' | 'mp3';
  defaultSampleRate: 44100 | 48000;
  defaultEngine: VoiceEngine;
  defaultQuality: 'vocal_quality' | 'fast_preview' | 'karaoke_clean';
  language: 'zh-CN' | 'en-US';
  logLevel: 'INFO' | 'DEBUG' | 'WARN';
  setRuntimeMode: (mode: RuntimeMode) => void;
  probeBackend: () => Promise<void>;
  updateSettings: (patch: Partial<SettingsState>) => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  runtimeMode: 'desktop',
  runtime: getRuntimeForMode('desktop'),
  backendLive: false,
  desktopApiUrl: 'http://127.0.0.1:8000',
  cloudApiUrl: 'https://gpu.my-studio.example.com',
  cloudAccessKey: '',
  projectDir: './runtime/projects',
  exportDir: './runtime/exports',
  modelDir: './models/downloads',
  cacheDir: './runtime/cache',
  defaultFormat: 'wav',
  defaultSampleRate: 44100,
  defaultEngine: 'seedvc',
  defaultQuality: 'vocal_quality',
  language: 'zh-CN',
  logLevel: 'INFO',
  setRuntimeMode: (mode) => {
    const url = mode === 'desktop' ? get().desktopApiUrl : get().cloudApiUrl;
    studioApi.setConfig({ baseUrl: url, accessKey: mode === 'cloud' ? get().cloudAccessKey : '' });
    set({
      runtimeMode: mode,
      runtime: getRuntimeForMode(mode),
      backendLive: false,
    });
  },
  probeBackend: async () => {
    const mode = get().runtimeMode;
    const url = mode === 'desktop' ? get().desktopApiUrl : get().cloudApiUrl;
    studioApi.setConfig({ baseUrl: url, accessKey: mode === 'cloud' ? get().cloudAccessKey : '' });
    const res = await studioApi.getSystem(mode);
    set({ runtime: res.data, backendLive: res.live });
  },
  updateSettings: (patch) => set((s) => ({ ...s, ...patch })),
}));
