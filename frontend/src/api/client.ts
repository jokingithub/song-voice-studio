import type {
  AnalysisRequest,
  ApplyEditRequest,
  Artifact,
  BaseModelFilesResponse,
  Batch,
  BatchList,
  BatchRequest,
  CleanupPreviewsResponse,
  ComparisonRequest,
  ConversionPreviewRequestPayload,
  ConversionRequestPayload,
  EditPreviewRequest,
  Job,
  JobType,
  MixParams,
  MixPresetsResponse,
  ModelItem,
  ModelDownloadJob,
  Preset,
  PresetInput,
  PresetList,
  Project,
  RealtimeCapabilities,
  RealtimeTuneRequest,
  RealtimeTuneResult,
  RealtimeVstListResponse,
  ReferenceVaultItem,
  RestorationRequest,
  RuntimeInfo,
  RuntimeMode,
  RvcRuntimeStatus,
  ScriptImportResponse,
  ScriptLine,
  ScriptRenderRequest,
  ScriptState,
  ScriptSynthesizeRequest,
  ScriptTranslateRequest,
  SeparationParams,
  SlicesRequest,
  SongVersion,
  SongVersionInput,
  SongVersionList,
  StemsRequest,
  StoragePathsResponse,
  TimelineRenderRequest,
  TimelineState,
  TrainingExportRequest,
  TrainingListenRequest,
  TrainingPrepareRequest,
  TrainingRunRequest,
  TranscriptionRequest,
  TtsCapabilities,
  TtsRequestPayload,
} from '@/types/api';
import { getRuntimeForMode } from '@/data/mockStudioData';
import { detectDefaultDesktopApiUrl } from '@/utils/desktopBridge';
import { decorateVaultItems } from '@/utils/voiceVaultMeta';

export interface ApiClientConfig {
  baseUrl: string;
  accessKey?: string;
}

/**
 * Unified API Client matching backend/app/main.py & contracts/openapi.yaml.
 * Works identically against desktop local FastAPI (127.0.0.1:8000) and personal cloud GPU server.
 */
export class StudioApiClient {
  private baseUrl: string;
  private accessKey?: string;

  constructor(config: ApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
    this.accessKey = config.accessKey;
  }

  setConfig(config: Partial<ApiClientConfig>) {
    if (config.baseUrl !== undefined) {
      this.baseUrl = config.baseUrl.replace(/\/$/, '');
    }
    if (config.accessKey !== undefined) {
      this.accessKey = config.accessKey;
    }
  }

  private headers(extra?: Record<string, string>): HeadersInit {
    const h: Record<string, string> = { ...(extra ?? {}) };
    if (this.accessKey) {
      h['Authorization'] = `Bearer ${this.accessKey}`;
    }
    return h;
  }

  private async extractError(res: Response, fallback: string): Promise<Error> {
    try {
      const data = await res.json();
      const detail = data?.detail ?? data?.error?.message;
      if (typeof detail === 'string') return new Error(detail);
      if (Array.isArray(detail) && detail[0]?.msg) return new Error(detail[0].msg);
    } catch {
      // ignore json parse failure
    }
    return new Error(`${fallback} (HTTP ${res.status})`);
  }

  async getSystem(fallbackMode: RuntimeMode = 'desktop'): Promise<{ data: RuntimeInfo; live: boolean }> {
    try {
      const res = await fetch(`${this.baseUrl}/api/v1/system`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await res.json();
      const mode: RuntimeMode = raw.runtime_mode ?? raw.mode ?? fallbackMode;
      const base = getRuntimeForMode(mode);
      return {
        live: true,
        data: {
          ...base,
          runtime_mode: mode,
          storage: raw.storage ?? base.storage,
          queue: raw.queue ?? base.queue,
          storage_root: raw.storage_root ?? base.storage_root,
          model_root: raw.model_root ?? undefined,
          log_dir: raw.log_dir ?? undefined,
          diagnostics: raw.diagnostics ?? null,
          disk_free_gb: raw.disk_free_gb ?? base.disk_free_gb,
          capabilities: raw.capabilities ?? base.capabilities,
          gpu: raw.gpu
            ? {
                available: Boolean(raw.gpu.available),
                name: raw.gpu.name ?? 'CPU 模式',
                vram_used_mb: raw.gpu.vram_used_mb ?? base.gpu?.vram_used_mb,
                vram_total_mb: raw.gpu.vram_total_mb ?? base.gpu?.vram_total_mb,
                utilization_pct:
                  typeof raw.gpu.utilization_pct === 'number'
                    ? raw.gpu.utilization_pct
                    : base.gpu?.utilization_pct,
                temperature_c:
                  typeof raw.gpu.temperature_c === 'number'
                    ? raw.gpu.temperature_c
                    : base.gpu?.temperature_c,
              }
            : base.gpu,
        },
      };
    } catch {
      return { live: false, data: getRuntimeForMode(fallbackMode) };
    }
  }

  async listModels(engine?: string, status?: string): Promise<ModelItem[] | null> {
    try {
      const params = new URLSearchParams();
      if (engine) params.set('engine', engine);
      if (status) params.set('status', status);
      const q = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(`${this.baseUrl}/api/v1/models${q}`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return null;
      const json = await res.json();
      return (json.items ?? []) as ModelItem[];
    } catch {
      return null;
    }
  }

  async listModelCatalog(engine?: string, status?: string): Promise<ModelItem[] | null> {
    try {
      const params = new URLSearchParams();
      if (engine) params.set('engine', engine);
      if (status) params.set('status', status);
      const query = params.toString() ? '?' + params.toString() : '';
      const res = await fetch(this.baseUrl + '/api/v1/models/catalog' + query, {
        headers: this.headers(),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const json = await res.json();
      return (json.items ?? []) as ModelItem[];
    } catch {
      return null;
    }
  }

  async startModelDownload(modelId: string): Promise<ModelDownloadJob> {
    const res = await fetch(
      this.baseUrl + '/api/v1/models/' + encodeURIComponent(modelId) + '/download',
      { method: 'POST', headers: this.headers() },
    );
    if (!res.ok) throw await this.extractError(res, '启动模型下载失败');
    return res.json();
  }

  async getModelDownload(jobId: string): Promise<ModelDownloadJob> {
    const res = await fetch(
      this.baseUrl + '/api/v1/models/downloads/' + encodeURIComponent(jobId),
      { headers: this.headers() },
    );
    if (!res.ok) throw await this.extractError(res, '查询模型下载状态失败');
    return res.json();
  }

  async cancelModelDownload(modelId: string, jobId?: string | null): Promise<ModelDownloadJob> {
    const url = jobId
      ? `${this.baseUrl}/api/v1/models/downloads/${encodeURIComponent(jobId)}/cancel`
      : `${this.baseUrl}/api/v1/models/${encodeURIComponent(modelId)}/download/cancel`;
    const res = await fetch(url, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '取消模型下载失败');
    return res.json();
  }

  async importLocalModel(payload: {
    engine: 'rvc' | 'uvr5';
    name?: string;
    modelFile: File;
    auxFile?: File | null;
  }): Promise<{ engine: string; model: ModelItem | null; items: ModelItem[] }> {
    const form = new FormData();
    form.append('engine', payload.engine);
    if (payload.name && payload.name.trim()) {
      form.append('name', payload.name.trim());
    }
    form.append('model_file', payload.modelFile);
    if (payload.auxFile) {
      form.append('aux_file', payload.auxFile);
    }
    const res = await fetch(`${this.baseUrl}/api/v1/models/import`, {
      method: 'POST',
      headers: this.headers(),
      body: form,
    });
    if (!res.ok) throw await this.extractError(res, '导入本地模型失败');
    return res.json();
  }

  async deleteRvcModel(modelId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/v1/models/rvc/${encodeURIComponent(modelId)}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok && res.status !== 204) throw await this.extractError(res, '删除 RVC 模型失败');
  }

  async getBaseModelFiles(modelId: string): Promise<BaseModelFilesResponse> {
    const res = await fetch(`${this.baseUrl}/api/v1/models/base/${encodeURIComponent(modelId)}/files`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取基础模型文件清单失败');
    return res.json();
  }

  async importBaseModelFile(modelId: string, slot: string, file: File): Promise<BaseModelFilesResponse> {
    const form = new FormData();
    form.append('slot', slot);
    form.append('file', file);
    const res = await fetch(`${this.baseUrl}/api/v1/models/base/${encodeURIComponent(modelId)}/import-file`, {
      method: 'POST',
      headers: this.headers(),
      body: form,
    });
    if (!res.ok) throw await this.extractError(res, '导入基础模型文件失败');
    return res.json();
  }

  async getRvcRuntimeStatus(): Promise<RvcRuntimeStatus | null> {
    try {
      const res = await fetch(`${this.baseUrl}/api/v1/rvc/runtime`, {
        headers: this.headers(),
      });
      if (!res.ok) return null;
      return res.json();
    } catch {
      return null;
    }
  }

  async startRvcRuntimeInstall(): Promise<RvcRuntimeStatus> {
    const res = await fetch(`${this.baseUrl}/api/v1/rvc/runtime/install`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '启动 RVC 运行环境安装失败');
    return res.json();
  }

  async cancelRvcRuntimeInstall(): Promise<RvcRuntimeStatus> {
    const res = await fetch(`${this.baseUrl}/api/v1/rvc/runtime/install/cancel`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '取消 RVC 运行环境安装失败');
    return res.json();
  }

  async getRealtimeCapabilities(): Promise<RealtimeCapabilities> {
    const res = await fetch(this.baseUrl + '/api/v1/realtime/capabilities', {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取实时变声能力失败');
    return res.json();
  }

  async getRvcRealtimeCapabilities(): Promise<RealtimeCapabilities> {
    const res = await fetch(this.baseUrl + '/api/v1/realtime/rvc/capabilities', {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取 RVC 实时变声能力失败');
    return res.json();
  }

  async getTtsCapabilities(): Promise<TtsCapabilities> {
    const res = await fetch(this.baseUrl + '/api/v1/tts/capabilities', {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取 TTS 能力失败');
    return res.json();
  }

  async listReferenceVault(limitProjects = 25): Promise<ReferenceVaultItem[]> {
    const res = await fetch(`${this.baseUrl}/api/v1/references?limit_projects=${limitProjects}`, {
      headers: this.headers(),
    });
    if (res.ok) {
      const { items }: { items: ReferenceVaultItem[] } = await res.json();
      return decorateVaultItems(items.map((item) => ({
        ...item,
        download_url: this.artifactDownloadUrl(item.artifact_id),
      })));
    }
    if (res.status !== 404) throw await this.extractError(res, '获取音色库失败');

    // Older remote servers expose references only through each project.
    const { items: projects } = await this.listProjects(1, limitProjects);
    const seen = new Set<string>();
    const results: ReferenceVaultItem[] = [];
    await Promise.all(
      projects.map(async (project) => {
        try {
          const artifacts = await this.listArtifacts(project.id);
          for (const art of artifacts) {
            if (art.kind !== 'reference') continue;
            const key = art.sha256 || `${art.filename}_${art.size_bytes ?? 0}`;
            if (seen.has(key)) continue;
            seen.add(key);
            results.push({
              artifact_id: art.id,
              project_id: project.id,
              project_name: project.name,
              filename: art.filename,
              sha256: art.sha256 ?? null,
              duration_ms: art.duration_ms ?? null,
              sample_rate: art.sample_rate ?? null,
              size_bytes: art.size_bytes ?? null,
              created_at: art.created_at,
              download_url: this.artifactDownloadUrl(art.id),
            });
          }
        } catch {
          // ignore unreachable project artifacts
        }
      })
    );
    return decorateVaultItems(results);
  }

  async listProjects(page = 1, pageSize = 50, status?: string): Promise<{ items: Project[]; total: number }> {
    const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
    if (status) params.set('status', status);
    const res = await fetch(`${this.baseUrl}/api/v1/projects?${params.toString()}`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取项目列表失败');
    return res.json();
  }

  async getProject(projectId: string): Promise<Project> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取项目失败');
    return res.json();
  }

  async createProject(name: string, mode = 'song_conversion'): Promise<Project> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name, mode }),
    });
    if (!res.ok) throw await this.extractError(res, '创建项目失败');
    return res.json();
  }

  async deleteProject(projectId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok && res.status !== 204) throw await this.extractError(res, '删除项目失败');
  }

  async uploadSource(projectId: string, file: File): Promise<Artifact> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/source`, {
      method: 'POST',
      headers: this.headers(),
      body: form,
    });
    if (!res.ok) throw await this.extractError(res, '上传原唱音频失败');
    return res.json();
  }

  async uploadReference(projectId: string, file: File): Promise<Artifact> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/reference`, {
      method: 'POST',
      headers: this.headers(),
      body: form,
    });
    if (!res.ok) throw await this.extractError(res, '上传参考音频失败');
    return res.json();
  }

  async startSeparation(projectId: string, params: SeparationParams): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/separation`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        model_id: params.model_id,
        preset: params.preset,
        denoise: params.denoise,
        dereverb: params.dereverb,
      }),
    });
    if (!res.ok) throw await this.extractError(res, '启动人声分离失败');
    return res.json();
  }

  async startConversionPreview(
    projectId: string,
    payload: ConversionPreviewRequestPayload
  ): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/conversion/preview`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '启动片段试听失败');
    return res.json();
  }

  async startConversion(projectId: string, payload: ConversionRequestPayload): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/conversion`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '启动整首变声失败');
    return res.json();
  }

  async startTts(projectId: string, payload: TtsRequestPayload): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/tts`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '启动 TTS 语音合成失败');
    return res.json();
  }

  async getMixPresets(): Promise<MixPresetsResponse> {
    const res = await fetch(`${this.baseUrl}/api/v1/mix/presets`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取混音预设失败');
    return res.json();
  }

  async startMixPreview(
    projectId: string,
    vocalArtifactId: string,
    instrumentalArtifactId: string,
    params: MixParams,
    segmentStartMs: number,
    segmentEndMs: number
  ): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/mix/preview`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ...params,
        vocal_artifact_id: vocalArtifactId,
        instrumental_artifact_id: instrumentalArtifactId,
        segment_start_ms: segmentStartMs,
        segment_end_ms: segmentEndMs,
      }),
    });
    if (!res.ok) throw await this.extractError(res, '启动混音片段试听失败');
    return res.json();
  }

  async startMixing(
    projectId: string,
    vocalArtifactId: string,
    instrumentalArtifactId: string,
    params: MixParams
  ): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/mix`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ...params,
        vocal_artifact_id: vocalArtifactId,
        instrumental_artifact_id: instrumentalArtifactId,
      }),
    });
    if (!res.ok) throw await this.extractError(res, '启动混音导出失败');
    return res.json();
  }

  async cancelJob(jobId: string): Promise<Job> {
    const res = await fetch(this.baseUrl + '/api/v1/jobs/' + encodeURIComponent(jobId) + '/cancel', {
      method: 'POST', headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '取消任务失败');
    return res.json();
  }

  async getJob(jobId: string): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/jobs/${jobId}`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '查询任务状态失败');
    return res.json();
  }

  async listArtifacts(projectId: string, includeHistory = false): Promise<Artifact[]> {
    const query = includeHistory ? '?include_history=true' : '';
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/artifacts${query}`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取项目产物失败');
    const data = await res.json();
    return data.items ?? [];
  }

  // ---- SongWorkflows: Comparisons, Presets, Versions, Local Edits, Batches ----

  async startComparison(projectId: string, payload: ComparisonRequest): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/comparisons`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '启动多音色对比试听失败');
    return res.json();
  }

  async listPresets(): Promise<PresetList> {
    const res = await fetch(`${this.baseUrl}/api/v1/presets`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取全局预设列表失败');
    return res.json();
  }

  async createPreset(payload: PresetInput): Promise<Preset> {
    const res = await fetch(`${this.baseUrl}/api/v1/presets`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '保存全局预设失败');
    return res.json();
  }

  async deletePreset(presetId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/v1/presets/${encodeURIComponent(presetId)}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '删除全局预设失败');
  }

  async listSongVersions(projectId: string): Promise<SongVersionList> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/versions`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取项目版本列表失败');
    return res.json();
  }

  async saveSongVersion(projectId: string, payload: SongVersionInput): Promise<SongVersion> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/versions`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '保存项目版本失败');
    return res.json();
  }

  async restoreSongVersion(projectId: string, versionId: string): Promise<SongVersion> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${projectId}/versions/${encodeURIComponent(versionId)}/restore`,
      {
        method: 'POST',
        headers: this.headers(),
      },
    );
    if (!res.ok) throw await this.extractError(res, '恢复项目版本失败');
    return res.json();
  }

  async startEditPreview(projectId: string, payload: EditPreviewRequest): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${projectId}/edits/preview`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '启动局部重做试听失败');
    return res.json();
  }

  async applyLocalEdit(projectId: string, jobId: string, payload: ApplyEditRequest = {}): Promise<SongVersion> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${projectId}/edits/${encodeURIComponent(jobId)}/apply`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) throw await this.extractError(res, '应用局部重做失败');
    return res.json();
  }

  async listBatches(): Promise<BatchList> {
    const res = await fetch(`${this.baseUrl}/api/v1/batches`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取批量任务列表失败');
    return res.json();
  }

  async createBatch(payload: BatchRequest): Promise<Batch> {
    const res = await fetch(`${this.baseUrl}/api/v1/batches`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '提交批量处理任务失败');
    return res.json();
  }

  async getBatch(batchId: string): Promise<Batch> {
    const res = await fetch(`${this.baseUrl}/api/v1/batches/${encodeURIComponent(batchId)}`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '查询批量任务状态失败');
    return res.json();
  }

  async cancelBatch(batchId: string): Promise<Batch> {
    const res = await fetch(`${this.baseUrl}/api/v1/batches/${encodeURIComponent(batchId)}/cancel`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '取消批量任务失败');
    return res.json();
  }

  async cancelBatchItem(batchId: string, itemId: string): Promise<Batch> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/batches/${encodeURIComponent(batchId)}/items/${encodeURIComponent(itemId)}/cancel`,
      {
        method: 'POST',
        headers: this.headers(),
      },
    );
    if (!res.ok) throw await this.extractError(res, '取消单项任务失败');
    return res.json();
  }

  async retryBatchItem(batchId: string, itemId: string): Promise<Batch> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/batches/${encodeURIComponent(batchId)}/items/${encodeURIComponent(itemId)}/retry`,
      {
        method: 'POST',
        headers: this.headers(),
      },
    );
    if (!res.ok) throw await this.extractError(res, '重试失败项失败');
    return res.json();
  }

  // ---- Studio Tools: Jobs, Analysis, Restoration, Stems, Slicing ----

  async listProjectJobs(projectId: string, type?: JobType, limit = 20): Promise<Job[]> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (type) params.set('type', type);
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/jobs?${params.toString()}`,
      { headers: this.headers() },
    );
    if (!res.ok) throw await this.extractError(res, '获取项目任务记录失败');
    const data = await res.json();
    return data.items ?? [];
  }

  async startAnalysis(projectId: string, payload: AnalysisRequest): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/analysis`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '启动声音分析失败');
    return res.json();
  }

  async startRestoration(projectId: string, payload: RestorationRequest): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/restoration`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '启动音频修复失败');
    return res.json();
  }

  async startStems(projectId: string, payload: StemsRequest): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/stems`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '启动多轨分轨失败');
    return res.json();
  }

  async startSlices(projectId: string, payload: SlicesRequest): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/slices`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '启动自动切片失败');
    return res.json();
  }

  // ---- Studio Tools: Timeline, Chorus & Pitch Correction ----

  async getTimeline(projectId: string): Promise<TimelineState> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/timeline`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '读取多轨时间线失败');
    return res.json();
  }

  async putTimeline(projectId: string, state: TimelineState): Promise<TimelineState> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/timeline`, {
      method: 'PUT',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(state),
    });
    if (!res.ok) throw await this.extractError(res, '保存多轨时间线失败');
    return res.json();
  }

  async undoTimeline(projectId: string, revision: number): Promise<TimelineState> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/timeline/undo`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ revision }),
    });
    if (!res.ok) throw await this.extractError(res, '撤销时间线失败');
    return res.json();
  }

  async renderTimeline(projectId: string, payload: TimelineRenderRequest): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/timeline/render`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '启动时间线渲染失败');
    return res.json();
  }

  // ---- Studio Tools: RVC Training ----

  async startTrainingPrepare(projectId: string, payload: TrainingPrepareRequest): Promise<Job> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/training/prepare`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) throw await this.extractError(res, '启动训练素材准备失败');
    return res.json();
  }

  async startTrainingRun(projectId: string, payload: TrainingRunRequest): Promise<Job> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/training/run`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '启动 RVC 训练失败');
    return res.json();
  }

  async startTrainingListen(projectId: string, payload: TrainingListenRequest): Promise<Job> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/training/listen`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) throw await this.extractError(res, '启动检查点试听失败');
    return res.json();
  }

  async startTrainingExport(projectId: string, payload: TrainingExportRequest): Promise<Job> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/training/export`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) throw await this.extractError(res, '启动音色模型导出入库失败');
    return res.json();
  }

  // ---- Studio Tools: Transcription, Script & Video ----

  async startTranscription(projectId: string, payload: TranscriptionRequest): Promise<Job> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/transcription`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) throw await this.extractError(res, '启动本地语音转写失败');
    return res.json();
  }

  async getScript(projectId: string): Promise<ScriptState> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/script`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '读取配音台本失败');
    return res.json();
  }

  async putScript(projectId: string, state: ScriptState): Promise<ScriptState> {
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/script`, {
      method: 'PUT',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(state),
    });
    if (!res.ok) throw await this.extractError(res, '保存配音台本失败');
    return res.json();
  }

  async importScript(projectId: string, text: string): Promise<ScriptImportResponse> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/script/import`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ text }),
      },
    );
    if (!res.ok) throw await this.extractError(res, '解析导入台本/字幕失败');
    return res.json();
  }

  async exportSubtitlesSrt(projectId: string, lines: ScriptLine[]): Promise<Blob> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/script/subtitles`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ lines }),
      },
    );
    if (!res.ok) throw await this.extractError(res, '导出 SRT 字幕失败');
    return res.blob();
  }

  async startScriptTranslate(projectId: string, payload: ScriptTranslateRequest): Promise<Job> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/script/translate`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) throw await this.extractError(res, '启动台词翻译/润色失败');
    return res.json();
  }

  async startScriptSynthesize(projectId: string, payload: ScriptSynthesizeRequest): Promise<Job> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/script/synthesize`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) throw await this.extractError(res, '启动逐句配音合成失败');
    return res.json();
  }

  async uploadVideo(projectId: string, file: File): Promise<Job> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/video`, {
      method: 'POST',
      headers: this.headers(),
      body: form,
    });
    if (!res.ok) throw await this.extractError(res, '上传视频并分离音轨失败');
    return res.json();
  }

  async startScriptRender(projectId: string, payload: ScriptRenderRequest): Promise<Job> {
    const res = await fetch(
      `${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/script/render`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) throw await this.extractError(res, '启动成片合成渲染失败');
    return res.json();
  }

  // ---- Realtime Extensions ----

  async getRealtimeVstPlugins(): Promise<RealtimeVstListResponse> {
    const res = await fetch(`${this.baseUrl}/api/v1/realtime/vst`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取 VST3 插件列表失败');
    return res.json();
  }

  async tuneRealtime(payload: RealtimeTuneRequest): Promise<RealtimeTuneResult> {
    const res = await fetch(`${this.baseUrl}/api/v1/realtime/tune`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await this.extractError(res, '获取实时调优推荐失败');
    return res.json();
  }

  async getStoragePaths(): Promise<StoragePathsResponse> {
    const res = await fetch(`${this.baseUrl}/api/v1/settings/paths`, {
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '获取存储目录设置失败');
    return res.json();
  }

  async updateStoragePaths(patch: {
    runtime_root?: string | null;
    model_root?: string | null;
  }): Promise<StoragePathsResponse> {
    const res = await fetch(`${this.baseUrl}/api/v1/settings/paths`, {
      method: 'PUT',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw await this.extractError(res, '保存存储目录失败');
    return res.json();
  }

  async cleanupPreviewCache(): Promise<CleanupPreviewsResponse> {
    const res = await fetch(`${this.baseUrl}/api/v1/settings/cleanup-previews`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!res.ok) throw await this.extractError(res, '清理试听缓存失败');
    return res.json();
  }

  artifactDownloadUrl(artifactId: string, pitchShift = 0): string {
    const query = pitchShift ? '?pitch_shift=' + pitchShift : '';
    return `${this.baseUrl}/api/v1/artifacts/${artifactId}/download` + query;
  }

  websocketUrl(path: string): string {
    if (this.baseUrl.startsWith('https://')) {
      return 'wss://' + this.baseUrl.slice('https://'.length) + path;
    }
    if (this.baseUrl.startsWith('http://')) {
      return 'ws://' + this.baseUrl.slice('http://'.length) + path;
    }
    return (window.location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + window.location.host + path;
  }
}

export const studioApi = new StudioApiClient({
  baseUrl: detectDefaultDesktopApiUrl(),
});
