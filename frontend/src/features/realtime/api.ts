import { studioApi } from '@/api/client';
export {
  RvcRealtimeSession,
  SeedVcRealtimeSession,
  type RealtimeSession,
  type RealtimeSessionHandlers,
} from '@/api/realtime';

export const realtimeApi = {
  getSeedVcCapabilities: () => studioApi.getRealtimeCapabilities(),
  getRvcCapabilities: () => studioApi.getRvcRealtimeCapabilities(),
  listSeedVcModels: () => studioApi.listModels('seedvc', 'ready'),
  listRvcModels: () => studioApi.listModels('rvc'),
  createRealtimeProject: (filename: string) =>
    studioApi.createProject('实时变声 · ' + filename, 'realtime_conversion'),
  uploadReference: (projectId: string, file: File) => studioApi.uploadReference(projectId, file),
};
