import { studioApi } from '@/api/client';
import type { TtsRequestPayload } from '@/types/api';

export const dubbingApi = {
  getCapabilities: () => studioApi.getTtsCapabilities(),
  createProject: (name: string) => studioApi.createProject(name, 'text_dubbing'),
  uploadReference: (projectId: string, file: File) => studioApi.uploadReference(projectId, file),
  startTts: (projectId: string, payload: TtsRequestPayload) => studioApi.startTts(projectId, payload),
  artifactDownloadUrl: (artifactId: string) => studioApi.artifactDownloadUrl(artifactId),
};
