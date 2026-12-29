export type RuntimeMode = 'desktop' | 'cloud';

export type ProjectMode = 'song_conversion' | 'realtime_conversion' | 'text_dubbing';
export type ProjectStatus = 'draft' | 'running' | 'completed' | 'failed' | 'cancelled' | 'separated' | 'converted' | 'mixed';

export type JobType = 'separation' | 'voice_conversion' | 'tts' | 'alignment' | 'mixing' | 'export';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type JobStage = 'validating' | 'separating' | 'converting' | 'synthesizing' | 'aligning' | 'mixing' | 'exporting';

export type EngineKind = 'uvr5' | 'rvc' | 'seedvc' | 'cosyvoice';
export type VoiceEngine = 'rvc' | 'seedvc';

export type ArtifactKind =
  | 'source'
  | 'reference'
  | 'vocals'
  | 'instrumental'
  | 'converted_vocal'
  | 'mix'
  | 'preview'
  | 'tts'
  | 'model';

export interface GpuInfo {
  available: boolean;
  name: string | null;
  vram_used_mb?: number;
  vram_total_mb?: number;
  utilization_pct?: number;
  temperature_c?: number;
}

export interface RuntimeDiagnostics {
  cuda_ready: boolean;
  gpu_vram_ok: boolean;
  ffmpeg_available: boolean;
  ffmpeg_path?: string | null;
  desktop_packaged: boolean;
}

export interface StoragePathsResponse {
  runtime_root: string;
  model_root: string;
  log_dir: string;
  config_path?: string;
  desktop_packaged: boolean;
  disk?: {
    runtime?: { free_gb?: number | null; total_gb?: number | null };
    models?: { free_gb?: number | null; total_gb?: number | null };
  };
  requires_restart: boolean;
}

export interface CleanupPreviewsResponse {
  deleted_files: number;
  freed_bytes: number;
  freed_mb: number;
}

export interface RuntimeInfo {
  runtime_mode: RuntimeMode;
  storage: 'local_filesystem' | 'object_storage';
  queue: 'local' | 'redis';
  gpu: GpuInfo | null;
  capabilities: Record<string, boolean>;
  limits?: {
    max_upload_mb?: number;
    concurrent_jobs?: number;
  } | null;
  storage_root?: string;
  model_root?: string;
  log_dir?: string;
  diagnostics?: RuntimeDiagnostics | null;
  disk_free_gb?: number;
  queue_depth?: number;
  latency_ms?: number;
}

export interface Project {
  id: string;
  name: string;
  mode: ProjectMode;
  status: ProjectStatus;
  deployment_mode?: RuntimeMode;
  source_artifact_id?: string | null;
  source_filename?: string;
  engine?: VoiceEngine;
  target_voice_name?: string;
  duration_ms?: number;
  processing_sec?: number;
  cover_image?: string;
  separation?: Record<string, unknown> | null;
  conversion?: Record<string, unknown> | null;
  mixing?: Record<string, unknown> | null;
  created_at: string;
  updated_at?: string;
}

export interface Artifact {
  conversion?: Partial<ConversionRequestPayload>;
  id: string;
  project_id: string;
  source_artifact_id?: string | null;
  kind: ArtifactKind;
  filename: string;
  media_type: string;
  storage_key: string;
  download_url?: string | null;
  duration_ms?: number | null;
  sample_rate?: number | null;
  channels?: number | null;
  size_bytes?: number | null;
  sha256?: string | null;
  created_at: string;
}

export interface Job {
  id: string;
  project_id: string;
  type: JobType;
  status: JobStatus;
  stage: JobStage;
  engine?: string | null;
  progress: number;
  message?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  metrics?: {
    gpu_memory_used_mb?: number;
    gpu_memory_total_mb?: number;
    elapsed_sec?: number;
    converted_vocal_artifact_id?: string;
    engine?: string;
    [key: string]: unknown;
  } | null;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
}

export interface ModelItem {
  id: string;
  engine: EngineKind;
  name: string;
  version: string;
  status: 'available' | 'downloading' | 'ready' | 'error';
  tasks: string[];
  sample_rate?: number | null;
  requires_reference_audio?: boolean;
  size_bytes?: number | null;
  vram_mb?: number;
  sha256_verified?: boolean;
  loaded?: boolean;
  download_progress?: number;
  description?: string;
  realtime_capable?: boolean;
  realtime_mode?: 'realtime' | 'experimental_fallback' | string;
  files?: string[];
  index_model_id?: string | null;
  runtime_available?: boolean;
  base_assets_available?: boolean;
  downloadable?: boolean;
  download_source?: string | null;
  download_sources?: string[];
  download_fallback_source?: string | null;
  download_size_bytes?: number | null;
  download_job_id?: string | null;
  download_error?: string | null;
}

export interface ModelDownloadJob {
  id: string;
  model_id: string;
  status: 'downloading' | 'completed' | 'error' | 'cancelled';
  progress: number;
  message?: string | null;
  error?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
}

export interface BaseModelFileSlot {
  slot: string;
  filename: string;
  label: string;
  exists: boolean;
  size_bytes: number | null;
}

export interface BaseModelFilesResponse {
  model_id: string;
  engine: EngineKind;
  name: string;
  target_root: string;
  files: BaseModelFileSlot[];
  ready_count: number;
  total_count: number;
  model?: ModelItem | null;
}

export interface RvcRuntimeStatus {
  installed: boolean;
  status: 'not_installed' | 'installing' | 'ready' | 'error';
  job_id?: string | null;
  progress: number;
  stage?: string;
  message?: string;
  error?: string | null;
  python_executable?: string;
  target_venv_dir?: string;
  cuda_available?: boolean | null;
  torch_version?: string | null;
  logs?: string[];
  started_at?: string | null;
  finished_at?: string | null;
}

export interface VoiceProfile {
  id: string;
  name: string;
  engine: VoiceEngine;
  artifact_id?: string | null;
  model_id?: string | null;
  index_model_id?: string | null;
  sample_rate?: number;
  tags: string[];
  cover_image: string;
  accent: 'amber' | 'cyan' | 'violet';
  subtitle: string;
  duration_sec?: number;
  created_at: string;
}

export interface SeparationParams {
  model_id: string;
  preset: 'vocal_quality' | 'fast_preview' | 'karaoke_clean';
  denoise: boolean;
  dereverb: boolean;
  skip_with_existing_inst: boolean;
}

export interface RvcParams {
  voice_id: string;
  f0_method: 'rmvpe' | 'crepe' | 'harvest' | 'pm';
  pitch_shift: number;
  index_rate: number;
  protect: number;
}

export interface SeedVcParams {
  voice_id: string;
  voice_model_id: 'seedvc-base-f0' | 'seedvc-small-wavenet';
  diffusion_steps: number;
  length_adjust: number;
  inference_cfg_rate: number;
  f0_condition: boolean;
  auto_f0_adjust: boolean;
  pitch_shift: number;
}

export interface ConversionRequestPayload {
  engine: 'seedvc' | 'rvc';
  use_index?: boolean;
  vocal_artifact_id: string;
  voice_model_id?: string | null;
  index_model_id?: string | null;
  reference_artifact_id?: string | null;
  f0_method?: 'rmvpe' | 'crepe' | 'harvest' | 'pm' | null;
  index_rate?: number;
  protect?: number;
  pitch_shift: number;
  diffusion_steps: number;
  length_adjust: number;
  inference_cfg_rate: number;
  f0_condition: boolean;
  auto_f0_adjust: boolean;
}

export interface ConversionPreviewRequestPayload extends ConversionRequestPayload {
  instrumental_artifact_id?: string;
  instrumental_pitch_shift?: number;
  segment_start_ms: number;
  segment_end_ms: number;
}

export interface SeedVcConversionRequest {
  vocal_artifact_id: string;
  reference_artifact_id: string;
  voice_model_id?: string;
  diffusion_steps?: number;
  length_adjust?: number;
  inference_cfg_rate?: number;
  f0_condition?: boolean;
  auto_f0_adjust?: boolean;
  pitch_shift?: number;
}

export interface TtsCapabilities {
  available: boolean;
  model_id: string | null;
  model_available?: boolean;
  source_available?: boolean;
  python_available?: boolean;
  runner_available?: boolean;
  gpu_available?: boolean;
  gpu_required?: boolean;
  sample_rate?: number;
  tasks?: string[];
}

export interface TtsRequestPayload {
  model_id?: string;
  text: string;
  mode?: 'zero_shot' | 'cross_lingual' | 'instruct';
  prompt_artifact_id: string;
  prompt_text?: string;
  instruction?: string;
  speed?: number;
  seed?: number;
  fp16?: boolean;
  text_frontend?: boolean;
}

export interface SeedVcPreviewRequest extends SeedVcConversionRequest {
  segment_start_ms: number;
  segment_end_ms: number;
}

export type MixPresetId = 'standard' | 'natural' | 'clear' | 'soft';

export interface MixPresetDefaults {
  auto_balance: boolean;
  music_ducking: boolean;
  ducking_db: number;
  clarity: number;
  naturalness: number;
}

export interface MixPresetItem {
  id: MixPresetId;
  name: string;
  description: string;
  defaults: MixPresetDefaults;
}

export interface MixControlRange {
  min: number;
  max: number;
  step: number;
}

export interface MixPresetsResponse {
  items: MixPresetItem[];
  controls: {
    vocal_gain_db: MixControlRange;
    instrumental_gain_db: MixControlRange;
    clarity: MixControlRange;
    naturalness: MixControlRange;
    ducking_db: MixControlRange;
  };
}

export interface MixRequest {
  instrumental_pitch_shift?: number;
  original_vocal_artifact_id?: string;
  vocal_artifact_id: string;
  instrumental_artifact_id: string;
  preset?: MixPresetId;
  vocal_gain_db?: number;
  instrumental_gain_db?: number;
  auto_balance?: boolean | null;
  music_ducking?: boolean | null;
  ducking_db?: number | null;
  clarity?: number | null;
  naturalness?: number | null;
  fade_in_ms?: number;
  fade_out_ms?: number;
  auto_loudness?: boolean;
  format?: 'wav' | 'mp3';
  sample_rate?: 22050 | 44100 | 48000;
}

export interface MixPreviewRequest extends MixRequest {
  segment_start_ms: number;
  segment_end_ms: number;
}

export interface MixParams {
  instrumental_pitch_shift?: number;
  original_vocal_artifact_id?: string;
  preset: MixPresetId;
  vocal_gain_db: number;
  instrumental_gain_db: number;
  auto_balance: boolean;
  music_ducking: boolean;
  ducking_db: number;
  clarity: number;
  naturalness: number;
  fade_in_ms: number;
  fade_out_ms: number;
  auto_loudness: boolean;
  format: 'wav' | 'mp3';
  sample_rate: 22050 | 44100 | 48000;
}

export interface RealtimeCapabilities {
  available: boolean;
  mode: 'realtime' | 'experimental_fallback' | 'unavailable' | string;
  model_id: string | null;
  dedicated_model_available?: boolean;
  source_available?: boolean;
  python_available?: boolean;
  gpu_required?: boolean;
  supported_sample_rates?: number[];
  default_block_ms?: number;
  default_crossfade_ms?: number;
  default_context_ms?: number;
  model_count?: number;
  runtime_available?: boolean;
  base_assets_available?: boolean;
  gpu_available?: boolean;
  reason?: string | null;
}

export interface ReferenceVaultItem {
  artifact_id: string;
  project_id: string;
  project_name: string;
  filename: string;
  display_name?: string;
  pinned?: boolean;
  prompt_text?: string;
  sha256?: string | null;
  duration_ms: number | null;
  sample_rate: number | null;
  size_bytes: number | null;
  created_at: string;
  download_url: string;
}

export interface RealtimeStartRequest {
  type: 'start';
  reference_artifact_id: string;
  voice_model_id?: string;
  sample_rate: number;
  channels: 1;
  block_ms: number;
  crossfade_ms: number;
  diffusion_steps: number;
  inference_cfg_rate?: number;
  max_prompt_length?: number;
  extra_context_ms?: number;
  extra_model_context_ms?: number;
  extra_right_ms?: number;
  fp16?: boolean;
  adaptive_diffusion?: boolean;
}

export interface RvcRealtimeStartRequest {
  type: 'start';
  voice_model_id: string;
  index_model_id?: string;
  sample_rate: number;
  channels: 1;
  block_ms: number;
  crossfade_ms: number;
  context_ms?: number;
  right_context_ms?: number;
  f0_method?: 'rmvpe' | 'crepe' | 'harvest' | 'pm';
  pitch_shift?: number;
  index_rate?: number;
  protect?: number;
}

export interface RealtimeReadyEvent {
  type: 'ready';
  engine?: 'seedvc' | 'rvc';
  model_id: string;
  mode: 'realtime' | 'experimental_fallback';
  sample_rate: number;
  block_frames: number;
  model_sample_rate: number;
  device: string;
  fp16?: boolean;
  diffusion_steps?: number;
  adaptive_diffusion?: boolean;
  context_ms?: number;
}

export interface RealtimeMetricsEvent {
  type: 'metrics';
  frame_index: number;
  inference_ms: number;
  block_ms: number;
  sample_rate: number;
  samples: number;
  diffusion_steps?: number;
  next_diffusion_steps?: number;
  adaptive_diffusion?: boolean;
  context_ms?: number;
  hubert_ms?: number;
  f0_ms?: number;
  synth_ms?: number;
}
