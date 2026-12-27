import { create } from 'zustand';
import type { Job, JobStage, JobType } from '@/types/api';
import { INITIAL_JOB_SAMPLE } from '@/data/mockStudioData';

interface TaskState {
  activeJob: Job | null;
  logs: string[];
  wsConnected: boolean;
  setActiveJob: (job: Job | null) => void;
  appendLog: (line: string) => void;
  clearLogs: () => void;
  simulateStageJob: (
    projectId: string,
    type: JobType,
    stage: JobStage,
    engine: string,
    label: string,
    onDone?: () => void
  ) => void;
  cancelActiveJob: () => void;
}

let activeTimer: ReturnType<typeof setInterval> | null = null;

export const useTaskStore = create<TaskState>((set, get) => ({
  activeJob: INITIAL_JOB_SAMPLE,
  logs: [
    '[11:20:41] 显卡检测：NVIDIA GeForce RTX 5070（12288 MB）已就绪',
    '[11:20:42] 正在加载 BS-RoFormer 人声分离权重...',
    '[11:20:55] 分离完成 → 人声干声与伴奏音轨已保存（44.1 kHz 立体声）',
  ],
  wsConnected: true,
  setActiveJob: (activeJob) => set({ activeJob }),
  appendLog: (line) => set((s) => ({ logs: [...s.logs.slice(-40), line] })),
  clearLogs: () => set({ logs: [] }),
  simulateStageJob: (projectId, type, stage, engine, label, onDone) => {
    if (activeTimer) clearInterval(activeTimer);
    const jobId = `job_${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    const timeStr = new Date().toTimeString().slice(0, 8);

    set({
      activeJob: {
        id: jobId,
        project_id: projectId,
        type,
        status: 'running',
        stage,
        engine,
        progress: 6,
        message: `${label}初始化引擎中...`,
        metrics: { gpu_memory_used_mb: 4120, gpu_memory_total_mb: 12288, elapsed_sec: 0.4 },
        created_at: now,
        started_at: now,
      },
    });
    get().appendLog(`[${timeStr}] [${engine}] 启动任务 ${jobId} (${label})`);

    let progress = 6;
    activeTimer = setInterval(() => {
      progress = Math.min(100, progress + Math.floor(11 + Math.random() * 14));
      const done = progress >= 100;
      const curTime = new Date().toTimeString().slice(0, 8);

      set((s) => ({
        activeJob: s.activeJob
          ? {
              ...s.activeJob,
              progress,
              status: done ? 'completed' : 'running',
              message: done ? `${label}完成` : `${label}推理中 (${progress}%)`,
              metrics: {
                gpu_memory_used_mb: done ? 3240 : Math.min(8640, 4200 + progress * 38),
                gpu_memory_total_mb: 12288,
                elapsed_sec: Number(((progress / 100) * 12.6).toFixed(1)),
              },
              finished_at: done ? new Date().toISOString() : null,
            }
          : null,
      }));

      if (done) {
        if (activeTimer) clearInterval(activeTimer);
        activeTimer = null;
        get().appendLog(`[${curTime}] [${engine}] 任务 ${jobId} 成功完成，缓存键已写入`);
        onDone?.();
      }
    }, 360);
  },
  cancelActiveJob: () => {
    if (activeTimer) {
      clearInterval(activeTimer);
      activeTimer = null;
    }
    const curTime = new Date().toTimeString().slice(0, 8);
    set((s) => ({
      activeJob: s.activeJob
        ? { ...s.activeJob, status: 'cancelled', message: '用户已手动取消任务' }
        : null,
      logs: [...s.logs, `[${curTime}] 任务已取消，释放 GPU 显存缓存`],
    }));
  },
}));
