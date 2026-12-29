import { studioApi } from '@/api/client';
import type {
  ConversionPreviewRequestPayload,
  ConversionRequestPayload,
  MixParams,
  SeparationParams,
} from '@/types/api';

export const songApi = {
  getProject: (projectId: string) => studioApi.getProject(projectId),
  listProjects: (page = 1, pageSize = 50) => studioApi.listProjects(page, pageSize),
  createProject: (name: string) => studioApi.createProject(name, 'song_conversion'),
  deleteProject: (projectId: string) => studioApi.deleteProject(projectId),
  listArtifacts: (projectId: string) => studioApi.listArtifacts(projectId),
  uploadSource: (projectId: string, file: File) => studioApi.uploadSource(projectId, file),
  uploadReference: (projectId: string, file: File) => studioApi.uploadReference(projectId, file),
  startSeparation: (projectId: string, params: SeparationParams) =>
    studioApi.startSeparation(projectId, params),
  startConversion: (projectId: string, payload: ConversionRequestPayload) =>
    studioApi.startConversion(projectId, payload),
  startConversionPreview: (projectId: string, payload: ConversionPreviewRequestPayload) =>
    studioApi.startConversionPreview(projectId, payload),
  startMixing: (
    projectId: string,
    vocalArtifactId: string,
    instrumentalArtifactId: string,
    params: MixParams,
  ) => studioApi.startMixing(projectId, vocalArtifactId, instrumentalArtifactId, params),
  getMixPresets: () => studioApi.getMixPresets(),
  listModels: () => studioApi.listModels(),
  listModelCatalog: () => studioApi.listModelCatalog(),
  artifactDownloadUrl: (artifactId: string, pitchShift = 0) =>
    studioApi.artifactDownloadUrl(artifactId, pitchShift),
};
