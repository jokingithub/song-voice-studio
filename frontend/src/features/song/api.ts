import { studioApi } from '@/api/client';
import type {
  ApplyEditRequest,
  ComparisonRequest,
  ConversionPreviewRequestPayload,
  ConversionRequestPayload,
  EditPreviewRequest,
  MixParams,
  PresetInput,
  SeparationParams,
  SongVersionInput,
} from '@/types/api';

export const songApi = {
  listProjects: (page = 1, pageSize = 50) => studioApi.listProjects(page, pageSize),
  getProject: (projectId: string) => studioApi.getProject(projectId),
  createProject: (name: string) => studioApi.createProject(name, 'song_conversion'),
  deleteProject: (projectId: string) => studioApi.deleteProject(projectId),
  listArtifacts: (projectId: string, includeHistory = false) =>
    studioApi.listArtifacts(projectId, includeHistory),
  uploadSource: (projectId: string, file: File) => studioApi.uploadSource(projectId, file),
  uploadReference: (projectId: string, file: File) => studioApi.uploadReference(projectId, file),
  startSeparation: (projectId: string, params: SeparationParams) =>
    studioApi.startSeparation(projectId, params),
  startConversion: (projectId: string, payload: ConversionRequestPayload) =>
    studioApi.startConversion(projectId, payload),
  startConversionPreview: (projectId: string, payload: ConversionPreviewRequestPayload) =>
    studioApi.startConversionPreview(projectId, payload),
  startComparison: (projectId: string, payload: ComparisonRequest) =>
    studioApi.startComparison(projectId, payload),
  listPresets: () => studioApi.listPresets(),
  createPreset: (payload: PresetInput) => studioApi.createPreset(payload),
  deletePreset: (presetId: string) => studioApi.deletePreset(presetId),
  listSongVersions: (projectId: string) => studioApi.listSongVersions(projectId),
  saveSongVersion: (projectId: string, payload: SongVersionInput) =>
    studioApi.saveSongVersion(projectId, payload),
  restoreSongVersion: (projectId: string, versionId: string) =>
    studioApi.restoreSongVersion(projectId, versionId),
  startEditPreview: (projectId: string, payload: EditPreviewRequest) =>
    studioApi.startEditPreview(projectId, payload),
  applyLocalEdit: (projectId: string, jobId: string, payload?: ApplyEditRequest) =>
    studioApi.applyLocalEdit(projectId, jobId, payload),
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
