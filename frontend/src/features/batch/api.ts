import { studioApi } from '@/api/client';
import type { BatchRequest } from '@/types/api';

export const batchApi = {
  listBatches: () => studioApi.listBatches(),
  createBatch: (payload: BatchRequest) => studioApi.createBatch(payload),
  getBatch: (batchId: string) => studioApi.getBatch(batchId),
  cancelBatch: (batchId: string) => studioApi.cancelBatch(batchId),
  cancelBatchItem: (batchId: string, itemId: string) => studioApi.cancelBatchItem(batchId, itemId),
  retryBatchItem: (batchId: string, itemId: string) => studioApi.retryBatchItem(batchId, itemId),
  createSongProject: (name: string) => studioApi.createProject(name, 'song_conversion'),
  uploadSource: (projectId: string, file: File) => studioApi.uploadSource(projectId, file),
  uploadReference: (projectId: string, file: File) => studioApi.uploadReference(projectId, file),
  listModels: () => studioApi.listModels(),
  listPresets: () => studioApi.listPresets(),
  artifactDownloadUrl: (artifactId: string) => studioApi.artifactDownloadUrl(artifactId),
};
