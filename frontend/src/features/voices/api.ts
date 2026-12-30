import { studioApi } from '@/api/client';

export const voicesApi = {
  listProjects: (page = 1, pageSize = 40) => studioApi.listProjects(page, pageSize),
  listArtifacts: (projectId: string) => studioApi.listArtifacts(projectId),
  listRvcCatalog: () => studioApi.listModelCatalog('rvc'),
  createVaultProject: (name: string) => studioApi.createProject(`音色库 · ${name}`, 'song_conversion'),
  uploadReference: (projectId: string, file: File) => studioApi.uploadReference(projectId, file),
  deleteProject: (projectId: string) => studioApi.deleteProject(projectId),
  deleteRvcModel: (modelId: string) => studioApi.deleteRvcModel(modelId),
  artifactDownloadUrl: (artifactId: string) => studioApi.artifactDownloadUrl(artifactId),
};
