export type RuntimeMode = 'desktop' | 'cloud';

export type ProjectMode = 'song_conversion' | 'realtime_conversion' | 'text_dubbing';
export type ProjectStatus = 'draft' | 'running' | 'completed' | 'failed' | 'cancelled' | 'separated' | 'converted' | 'mixed';

export type JobType =
  | 'separation'
  | 'voice_conversion'
  | 'tts'
  | 'alignment'
  | 'mixing'
  | 'export'
  | 'analysis'
  | 'restoration'
  | 'stems'
  | 'slicing'
  | 'timeline'
  | 'training'
  | 'transcription'
  | 'dubbing'
  | 'video';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type JobStage =
  | 'validating'
  | 'separating'
  | 'converting'
  | 'synthesizing'
  | 'aligning'
  | 'mixing'
  | 'exporting'
  | 'analyzing'
  | 'restoring'
  | 'slicing'
  | 'rendering'
  | 'training'
  | 'transcribing';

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
  | 'model'
  | 'processed'
  | 'stem'
  | 'slice'
  | 'video'
  | 'subtitle'
  | 'recording';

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
  pitch_supported?: boolean;
  pitch_shift?: number;
}

export interface RealtimePitchEvent {
  type: 'pitch';
  pitch_shift: number;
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
  pitch_shift?: number;
  effects_ms?: number;
  vst_ms?: number;
  vst_latency_samples?: number;
  vst_error?: string | null;
}

// ---- SongWorkflows: Multi-voice comparison, Presets & Versions, Local Edit, Batch ----

export interface ConversionSettings {
  engine: 'rvc' | 'seedvc';
  voice_model_id?: string | null;
  reference_artifact_id?: string | null;
  index_model_id?: string | null;
  f0_method?: 'rmvpe' | 'crepe' | 'harvest' | 'pm' | null;
  pitch_shift?: number;
  index_rate?: number;
  protect?: number;
  use_index?: boolean;
  diffusion_steps?: number;
  length_adjust?: number;
  inference_cfg_rate?: number;
  f0_condition?: boolean;
  auto_f0_adjust?: boolean;
}

export interface MixSettings {
  instrumental_pitch_shift?: number;
  vocal_gain_db?: number;
  instrumental_gain_db?: number;
  fade_in_ms?: number;
  fade_out_ms?: number;
  auto_loudness?: boolean;
  format?: 'wav' | 'mp3';
  sample_rate?: 22050 | 44100 | 48000;
  preset?: MixPresetId;
  auto_balance?: boolean | null;
  music_ducking?: boolean | null;
  ducking_db?: number | null;
  clarity?: number | null;
  naturalness?: number | null;
}

export interface NamedConversion {
  name: string;
  conversion: ConversionSettings;
}

export interface PresetInput extends NamedConversion {
  mix?: MixSettings;
}

export interface Preset extends PresetInput {
  id: string;
  created_at: string;
  mix: MixSettings;
}

export interface PresetList {
  items: Preset[];
}

export interface SongVersionInput extends PresetInput {
  vocal_artifact_id?: string | null;
}

export interface SongVersion extends Preset {
  project_id: string;
  source_artifact_id: string;
  vocal_artifact_id: string;
  parent_version_id: string | null;
}

export interface SongVersionList {
  items: SongVersion[];
  active_version_id: string | null;
}

export interface ComparisonRequest {
  vocal_artifact_id: string;
  instrumental_artifact_id?: string | null;
  segment_start_ms: number;
  segment_end_ms: number;
  variants: NamedConversion[];
}

export interface ComparisonResult extends NamedConversion {
  preview_artifact_id: string;
  preview_mix_artifact_id: string | null;
}

export interface EditPreviewRequest {
  base_artifact_id: string;
  vocal_artifact_id: string;
  segment_start_ms: number;
  segment_end_ms: number;
  crossfade_ms?: number;
  conversion: ConversionSettings;
}

export interface ApplyEditRequest {
  name?: string;
  mix?: MixSettings;
}

export interface BatchSeparationSettings {
  model_id?: string;
  preset?: SeparationParams['preset'];
  denoise?: boolean;
  dereverb?: boolean;
}

export interface BatchItemInput {
  project_id: string;
  source_artifact_id: string;
  separation?: BatchSeparationSettings;
  conversion?: ConversionSettings;
  mix?: MixSettings;
}

export interface BatchRequest {
  items: BatchItemInput[];
}

export type BatchStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type BatchStage = 'separation' | 'conversion' | 'mixing';

export interface BatchItem {
  id: string;
  project_id: string;
  source_artifact_id: string;
  filename: string;
  status: BatchStatus;
  stage: BatchStage;
  progress: number;
  job_id: string | null;
  error_message: string | null;
  output_artifact_id: string | null;
  output_path: string | null;
}

export interface Batch {
  id: string;
  created_at: string;
  status: BatchStatus;
  items: BatchItem[];
}

export interface BatchList {
  items: Batch[];
}

// ---- Studio Tools: Analysis, Restoration, Stems, Slicing ----

export interface PitchPoint {
  time_ms: number;
  hz: number | null;
  midi: number | null;
  cents: number | null;
}

export interface SpectrumPoint {
  hz: number;
  db: number;
}

export interface SpectrogramData {
  times_ms: number[];
  frequencies_hz: number[];
  db: number[][];
}

export interface AnalysisSuggestions {
  pitch_shift: number;
  index_rate: number;
  protect: number;
}

export interface AnalysisRequest {
  artifact_id: string;
  start_ms?: number;
  end_ms?: number | null;
  compare_artifact_id?: string | null;
}

export interface AnalysisResult {
  artifact_id: string;
  start_ms: number;
  end_ms: number;
  pitch: PitchPoint[];
  min_hz: number | null;
  max_hz: number | null;
  range_hz: [number | null, number | null] | null;
  spectrum: SpectrumPoint[];
  spectrogram: SpectrogramData;
  lufs: number | null;
  peak_db: number | null;
  dynamic_db: number | null;
  noise_db: number | null;
  snr_db: number | null;
  voiced_ratio: number;
  brightness: number;
  thickness: number;
  breathiness: number;
  similarity: number | null;
  score: number;
  reasons: string[];
  suggestions: AnalysisSuggestions;
}

export interface RestorationRequest {
  artifact_id: string;
  start_ms?: number;
  end_ms?: number | null;
  denoise?: boolean;
  dereverb?: boolean;
  hum_hz?: 0 | 50 | 60;
  deess?: boolean;
  deplosive?: boolean;
  enhance?: boolean;
  target_lufs?: number | null;
  super_resolution?: boolean;
}

export interface RestorationResult {
  original_artifact_id: string;
  processed_artifact_id: string;
  matched_artifact_id: string;
  input_lufs: number | null;
  output_lufs: number | null;
}

export type StemsMode = 'band' | 'vocals' | 'all';

export interface StemsRequest {
  artifact_id: string;
  mode: StemsMode;
}

export interface StemItem {
  name: string;
  artifact_id: string;
}

export interface StemsResult {
  stems: StemItem[];
  engine: string;
}

export interface SlicesRequest {
  artifact_id: string;
  threshold_db?: number;
  min_silence_ms?: number;
  min_clip_ms?: number;
  padding_ms?: number;
  max_clip_ms?: number;
}

export interface SliceItem {
  start_ms: number;
  end_ms: number;
  artifact_id: string;
}

export interface SlicesResult {
  slices: SliceItem[];
}

// ---- Studio Tools: Timeline, Chorus & Pitch Correction ----

export type TuningScale = 'chromatic' | 'major' | 'minor';

export interface TuningCurvePoint {
  time_ms: number;
  midi: number;
}

export interface ClipTuning {
  root?: number;
  scale?: TuningScale;
  target_midi?: number | null;
  strength?: number;
  curve?: TuningCurvePoint[];
}

export interface TimelineClip {
  id: string;
  artifact_id: string;
  start_ms: number;
  end_ms: number;
  position_ms: number;
  gain_db?: number;
  pitch_shift?: number;
  fade_in_ms?: number;
  fade_out_ms?: number;
  conversion?: ConversionSettings | null;
  tuning?: ClipTuning | null;
}

export interface TimelineTrack {
  id: string;
  name: string;
  mute?: boolean;
  solo?: boolean;
  pan?: number;
  gain_db?: number;
  clips: TimelineClip[];
}

export interface TimelineState {
  revision: number;
  tracks: TimelineTrack[];
}

export interface TimelineRenderRequest {
  revision: number;
  preview?: boolean;
  start_ms?: number;
  end_ms?: number | null;
  export_stems?: boolean;
}

export interface TimelineRenderStem {
  track_id: string;
  artifact_id: string;
}

export interface TimelineRenderResult {
  revision: number;
  mix_artifact_id: string;
  stems: TimelineRenderStem[];
  reused_clips: number;
}

// ---- Studio Tools: RVC Training ----

export interface TrainingPrepareRequest {
  artifact_ids: string[];
  denoise?: boolean;
  dereverb?: boolean;
  min_silence_ms?: number;
  max_clip_ms?: number;
}

export interface TrainingPreparedClip {
  artifact_id: string;
  duration_ms: number;
  score: number;
  reasons: string[];
}

export interface TrainingPrepareResult {
  clips: TrainingPreparedClip[];
}

export interface TrainingRunRequest {
  prepare_job_id: string;
  clip_ids: string[];
  epochs?: number;
  batch_size?: number;
  save_every?: number;
  learning_rate?: number;
  resume_job_id?: string | null;
  resume_epoch?: number | null;
}

export interface TrainingLossPoint {
  epoch: number;
  loss: number;
}

export interface TrainingMetrics {
  epoch: number;
  epochs: number;
  losses: TrainingLossPoint[];
  vram_mb: number | null;
  eta_seconds: number | null;
  checkpoints: number[];
  prepare_job_id?: string | null;
  clip_ids?: string[];
}

export interface TrainingListenRequest {
  training_job_id: string;
  epoch: number;
  artifact_id: string;
}

export interface TrainingListenResult {
  audio_artifact_id: string;
}

export interface TrainingExportRequest {
  training_job_id: string;
  epoch: number;
  name: string;
}

export interface TrainingExportResult {
  voice_model_id: string;
  index_model_id: string | null;
  pth_artifact_id: string;
  index_artifact_id: string | null;
  training_job_id: string;
  epoch: number;
}

// ---- Studio Tools: Transcription, Script & Video ----

export interface ScriptLine {
  id: string;
  start_ms: number;
  end_ms: number;
  speaker: string;
  text: string;
  translation?: string;
  versions?: string[];
  selected_artifact_id?: string | null;
}

export interface ScriptRole {
  name: string;
  prompt_artifact_id: string;
  prompt_text?: string;
  instruction?: string;
  speed?: number;
}

export interface ScriptState {
  revision: number;
  lines: ScriptLine[];
  roles: ScriptRole[];
  video_artifact_id?: string | null;
  background_artifact_id?: string | null;
}

export interface TranscriptionRequest {
  artifact_id: string;
  language?: string;
  speakers?: number;
}

export interface TranscriptionResult {
  segments: ScriptLine[];
  text: string;
  language: string;
}

export interface ScriptImportResponse {
  lines: ScriptLine[];
}

export interface ScriptTranslateRequest {
  lines: ScriptLine[];
  target_language: 'en' | 'zh';
  polish?: boolean;
}

export interface ScriptTranslateResult {
  lines: ScriptLine[];
}

export interface ScriptSynthesizeRequest {
  revision: number;
  line_id: string;
}

export interface ScriptSynthesizeResult {
  line_id: string;
  audio_artifact_id: string;
  duration_ms: number;
  overrun_ms: number;
}

export interface VideoUploadResult {
  video_artifact_id: string;
  audio_artifact_id: string;
  dialogue_artifact_id: string;
  background_artifact_id: string;
  duration_ms: number;
}

export interface ScriptRenderRequest {
  revision: number;
  include_video?: boolean;
  align?: boolean;
  background_gain_db?: number;
}

export interface ScriptRenderOverrun {
  line_id: string;
  overrun_ms: number;
}

export interface ScriptRenderResult {
  audio_artifact_id: string;
  video_artifact_id: string | null;
  subtitle_artifact_id: string;
  overruns: ScriptRenderOverrun[];
}

// ---- Realtime Extensions: FX, VST3, Hotkeys, Recording, Auto-Tune ----

export type RealtimeEffectStyle = 'clean' | 'electronic' | 'robot' | 'phone';

export interface RealtimeEffectsConfig {
  denoise?: number;
  low_db?: number;
  mid_db?: number;
  high_db?: number;
  compression?: number;
  reverb?: number;
  delay?: number;
  space?: number;
  distortion?: number;
  style?: RealtimeEffectStyle;
  vst_id?: string | null;
  vst_bypass?: boolean;
}

export interface RealtimeVstPlugin {
  id: string;
  name: string;
}

export interface RealtimeVstListResponse {
  available: boolean;
  items: RealtimeVstPlugin[];
  reason?: string;
}

export interface RealtimeHotkeyConfig {
  ptt?: string;
  next?: string;
}

export interface RealtimeRecordedEvent {
  type: 'recorded';
  raw_artifact_id: string;
  processed_artifact_id: string;
  duration_ms: number;
}

export interface RealtimeTuneRequest {
  block_ms: number;
  latency_ms: number;
  inference_ms: number;
  dropped_blocks: number;
  buffer_ms: number;
  gpu_load?: number | null;
}

export interface RealtimeTuneResult {
  block_ms: number;
  buffer_ms: number;
  reason: string;
}
