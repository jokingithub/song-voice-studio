import type { ReferenceVaultItem } from '@/types/api';

export const LS_VOICE_META = 'svs_voice_meta_v1';
export const LS_VOICE_HIDDEN = 'svs_voice_hidden_v1';

export interface StoredVoiceMeta {
  name?: string;
  tags?: string[];
  promptText?: string;
  note?: string;
  coverIdx?: number;
  pinned?: boolean;
}

export function readVoiceMetaMap(): Record<string, StoredVoiceMeta> {
  try {
    return JSON.parse(localStorage.getItem(LS_VOICE_META) || '{}') || {};
  } catch {
    return {};
  }
}

export function writeVoiceMetaMap(map: Record<string, StoredVoiceMeta>): void {
  try {
    localStorage.setItem(LS_VOICE_META, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function readHiddenVoiceSet(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(LS_VOICE_HIDDEN) || '[]') || []);
  } catch {
    return new Set();
  }
}

export function writeHiddenVoiceSet(hidden: Set<string>): void {
  try {
    localStorage.setItem(LS_VOICE_HIDDEN, JSON.stringify(Array.from(hidden)));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function decorateVaultItems(raw: ReferenceVaultItem[]): ReferenceVaultItem[] {
  const metaMap = readVoiceMetaMap();
  const hidden = readHiddenVoiceSet();
  const visible: ReferenceVaultItem[] = [];

  for (const item of raw) {
    const sig = item.sha256 || `${item.filename}_${item.size_bytes ?? 0}`;
    if (hidden.has(sig)) continue;
    const meta = metaMap[sig] || {};
    const fallbackName = item.project_name?.startsWith('音色库 · ')
      ? item.project_name.replace(/^音色库 · /, '').trim()
      : item.filename.replace(/\.[^.]+$/, '');
    visible.push({
      ...item,
      display_name: (meta.name || '').trim() || fallbackName || item.filename,
      pinned: Boolean(meta.pinned),
      prompt_text: meta.promptText || '',
    });
  }

  return visible.sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return (b.created_at || '').localeCompare(a.created_at || '');
  });
}
