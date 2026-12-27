import { create } from 'zustand';
import type {
  Artifact,
  MixParams,
  Project,
  RvcParams,
  SeedVcParams,
  SeparationParams,
  VoiceEngine,
} from '@/types/api';
import { MOCK_ARTIFACTS, MOCK_PROJECTS } from '@/data/mockStudioData';

export type WorkflowStepId = 1 | 2 | 3 | 4 | 5;

interface ProjectState {
  projects: Project[];
  currentProject: Project;
  activeStep: WorkflowStepId;
  artifacts: Artifact[];
  selectedEngine: VoiceEngine;
  separationParams: SeparationParams;
  rvcParams: RvcParams;
  seedVcParams: SeedVcParams;
  mixParams: MixParams;
  abMode: 'original' | 'converted';
  setActiveStep: (step: WorkflowStepId) => void;
  setProjectName: (name: string) => void;
  selectProject: (projectId: string) => void;
  setSelectedEngine: (engine: VoiceEngine) => void;
  updateSeparation: (patch: Partial<SeparationParams>) => void;
  updateRvc: (patch: Partial<RvcParams>) => void;
  updateSeedVc: (patch: Partial<SeedVcParams>) => void;
  updateMix: (patch: Partial<MixParams>) => void;
  setAbMode: (mode: 'original' | 'converted') => void;
  addProject: (project: Project) => void;
  deleteProject: (projectId: string) => void;
  setArtifacts: (items: Artifact[]) => void;
}

export const useProjectStore = create<ProjectState>((set) => ({
  projects: MOCK_PROJECTS,
  currentProject: MOCK_PROJECTS[0],
  activeStep: 1,
  artifacts: MOCK_ARTIFACTS,
  selectedEngine: 'seedvc',
  separationParams: {
    model_id: 'bs-roformer',
    preset: 'vocal_quality',
    denoise: false,
    dereverb: true,
    skip_with_existing_inst: false,
  },
  rvcParams: {
    voice_id: 'voice_crystal_tenor',
    f0_method: 'rmvpe',
    pitch_shift: 0,
    index_rate: 0.75,
    protect: 0.33,
  },
  seedVcParams: {
    voice_id: 'voice_amber_silk',
    voice_model_id: 'seedvc-base-f0',
    diffusion_steps: 35,
    length_adjust: 1.0,
    inference_cfg_rate: 0.7,
    f0_condition: true,
    auto_f0_adjust: false,
    pitch_shift: 0,
  },
  mixParams: {
    preset: 'natural',
    vocal_gain_db: 0,
    instrumental_gain_db: 0,
    auto_balance: true,
    music_ducking: true,
    ducking_db: 4.0,
    clarity: 0.35,
    naturalness: 0.25,
    fade_in_ms: 0,
    fade_out_ms: 0,
    auto_loudness: true,
    format: 'wav',
    sample_rate: 44100,
  },
  abMode: 'converted',
  setActiveStep: (activeStep) => set({ activeStep }),
  setProjectName: (name) =>
    set((s) => ({
      currentProject: { ...s.currentProject, name },
      projects: s.projects.map((p) => (p.id === s.currentProject.id ? { ...p, name } : p)),
    })),
  selectProject: (projectId) =>
    set((s) => {
      const found = s.projects.find((p) => p.id === projectId);
      return found ? { currentProject: found } : s;
    }),
  setSelectedEngine: (selectedEngine) => set({ selectedEngine }),
  updateSeparation: (patch) =>
    set((s) => ({ separationParams: { ...s.separationParams, ...patch } })),
  updateRvc: (patch) => set((s) => ({ rvcParams: { ...s.rvcParams, ...patch } })),
  updateSeedVc: (patch) => set((s) => ({ seedVcParams: { ...s.seedVcParams, ...patch } })),
  updateMix: (patch) => set((s) => ({ mixParams: { ...s.mixParams, ...patch } })),
  setAbMode: (abMode) => set({ abMode }),
  addProject: (project) =>
    set((s) => ({
      projects: [project, ...s.projects],
      currentProject: project,
    })),
  deleteProject: (projectId) =>
    set((s) => ({
      projects: s.projects.filter((p) => p.id !== projectId),
    })),
  setArtifacts: (artifacts) => set({ artifacts }),
}));
