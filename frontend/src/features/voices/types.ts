import type { ModelItem } from '@/types/api';

export type VoiceCategory = 'all' | 'reference' | 'rvc';
export type VoiceSortBy = 'default' | 'duration' | 'name';

export interface ReferenceVoiceEntry {
  kind: 'reference';
  sig: string;
  artifactId: string;
  projectId: string;
  projectName: string;
  filename: string;
  displayName: string;
  tags: string[];
  promptText: string;
  note: string;
  coverIdx: number;
  pinned: boolean;
  standalone: boolean;
  durationSec: number;
  sampleRate: string;
  sizeKb: number;
  createdAt: string;
  downloadUrl: string;
}

export interface RvcVoiceEntry {
  kind: 'rvc';
  sig: string;
  modelId: string;
  filename: string;
  displayName: string;
  tags: string[];
  note: string;
  coverIdx: number;
  pinned: boolean;
  status: ModelItem['status'];
  sampleRate: string;
  sizeMb: string;
  indexModelId: string | null;
  runtimeAvailable: boolean;
  baseAssetsAvailable: boolean;
}

export type VoiceEntry = ReferenceVoiceEntry | RvcVoiceEntry;

export interface VoiceEditorDraft {
  file: File | null;
  name: string;
  tags: string;
  promptText: string;
  note: string;
  coverIdx: number;
  pinned: boolean;
}
