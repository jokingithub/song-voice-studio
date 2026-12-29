import { studioApi } from '@/api/client';

export const historyApi = {
  listProjects: (page = 1, pageSize = 50) => studioApi.listProjects(page, pageSize),
  deleteProject: (projectId: string) => studioApi.deleteProject(projectId),
};
