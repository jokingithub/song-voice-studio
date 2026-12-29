import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  readHiddenVoiceSet,
  readVoiceMetaMap,
  writeHiddenVoiceSet,
  writeVoiceMetaMap,
} from '@/utils/voiceVaultMeta';
import { voicesApi } from '../api';
import type {
  ReferenceVoiceEntry,
  RvcVoiceEntry,
  VoiceCategory,
  VoiceEditorDraft,
  VoiceEntry,
  VoiceSortBy,
} from '../types';

export function useVoiceVault() {
  const [refItems, setRefItems] = useState<ReferenceVoiceEntry[]>([]);
  const [rvcItems, setRvcItems] = useState<RvcVoiceEntry[]>([]);
  const [rvcBaseReady, setRvcBaseReady] = useState(true);
  const [loading, setLoading] = useState(true);

  const [category, setCategory] = useState<VoiceCategory>('all');
  const [onlyPinned, setOnlyPinned] = useState(false);
  const [onlyShort, setOnlyShort] = useState(false);
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<VoiceSortBy>('default');

  const [playingId, setPlayingId] = useState<string | null>(null);
  const [hiddenCount, setHiddenCount] = useState(() => readHiddenVoiceSet().size);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadSeqRef = useRef(0);

  const loadVault = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const [{ items: projects }, catalogModels] = await Promise.all([
        voicesApi.listProjects(1, 40),
        voicesApi.listRvcCatalog().catch(() => null),
      ]);
      if (loadSeqRef.current !== seq) return;

      const metaMap = readVoiceMetaMap();
      const hidden = readHiddenVoiceSet();
      setHiddenCount(hidden.size);

      // 1. Collect Reference dry-vocal voices
      const seen = new Set<string>();
      const collectedRefs: ReferenceVoiceEntry[] = [];
      await Promise.allSettled(
        projects.map(async (proj) => {
          const arts = await voicesApi.listArtifacts(proj.id);
          const hasNonRef = arts.some((a) => a.kind !== 'reference');
          const standalone = !hasNonRef && (proj.name.startsWith('音色库') || arts.length <= 1);
          for (const a of arts) {
            if (a.kind !== 'reference') continue;
            const sig = a.sha256 || `${a.filename}_${a.size_bytes ?? 0}`;
            if (seen.has(sig) || hidden.has(sig)) continue;
            seen.add(sig);
            const meta = metaMap[sig] || {};
            const fallbackName = proj.name.startsWith('音色库 · ')
              ? proj.name.replace(/^音色库 · /, '').trim()
              : a.filename.replace(/\.[^.]+$/, '');
            collectedRefs.push({
              kind: 'reference',
              sig,
              artifactId: a.id,
              projectId: proj.id,
              projectName: proj.name,
              filename: a.filename,
              displayName: (meta.name || '').trim() || fallbackName || a.filename,
              tags: Array.isArray(meta.tags) ? meta.tags : [],
              promptText: meta.promptText || '',
              note: meta.note || '',
              coverIdx: typeof meta.coverIdx === 'number' ? meta.coverIdx : collectedRefs.length % 3,
              pinned: Boolean(meta.pinned),
              standalone,
              durationSec: a.duration_ms ? Number((a.duration_ms / 1000).toFixed(1)) : 0,
              sampleRate: a.sample_rate ? `${(a.sample_rate / 1000).toFixed(1)} kHz` : '--',
              sizeKb: a.size_bytes ? Math.round(a.size_bytes / 1024) : 0,
              createdAt: a.created_at,
              downloadUrl: voicesApi.artifactDownloadUrl(a.id),
            });
          }
        }),
      );
      if (loadSeqRef.current !== seq) return;
      setRefItems(collectedRefs);

      // 2. Collect RVC .pth voice models
      const rvcList = catalogModels ?? [];
      const baseAsset = rvcList.find((m) => m.id === 'rvc-base-assets');
      setRvcBaseReady(baseAsset ? baseAsset.status === 'ready' : true);

      const collectedRvc: RvcVoiceEntry[] = rvcList
        .filter((m) => m.id !== 'rvc-base-assets')
        .map((m, idx) => {
          const sig = `rvc:${m.id}`;
          const meta = metaMap[sig] || {};
          return {
            kind: 'rvc',
            sig,
            modelId: m.id,
            filename: m.files?.[0] || `${m.id}.pth`,
            displayName: (meta.name || '').trim() || m.name,
            tags: Array.isArray(meta.tags) ? meta.tags : [],
            note: meta.note || '',
            coverIdx: typeof meta.coverIdx === 'number' ? meta.coverIdx : (idx + 1) % 3,
            pinned: Boolean(meta.pinned),
            status: m.status,
            sampleRate: m.sample_rate ? `${(m.sample_rate / 1000).toFixed(1)} kHz` : '自动',
            sizeMb: m.size_bytes ? `${(m.size_bytes / 1024 / 1024).toFixed(1)} MB` : '--',
            indexModelId: m.index_model_id ?? null,
            runtimeAvailable: m.runtime_available !== false,
            baseAssetsAvailable: m.base_assets_available !== false,
          };
        });
      setRvcItems(collectedRvc);
    } catch {
      if (loadSeqRef.current === seq) {
        setRefItems([]);
        setRvcItems([]);
      }
    } finally {
      if (loadSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadVault();
    return () => {
      loadSeqRef.current += 1;
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, [loadVault]);

  const togglePlay = useCallback(
    (entry: ReferenceVoiceEntry) => {
      if (playingId === entry.artifactId) {
        audioRef.current?.pause();
        setPlayingId(null);
        return;
      }
      if (!audioRef.current) {
        audioRef.current = new Audio();
        audioRef.current.onended = () => setPlayingId(null);
      }
      audioRef.current.src = entry.downloadUrl;
      void audioRef.current
        .play()
        .then(() => setPlayingId(entry.artifactId))
        .catch(() => setPlayingId(null));
    },
    [playingId],
  );

  const togglePin = useCallback((entry: VoiceEntry) => {
    const map = readVoiceMetaMap();
    map[entry.sig] = { ...(map[entry.sig] || {}), pinned: !entry.pinned };
    writeVoiceMetaMap(map);
    if (entry.kind === 'reference') {
      setRefItems((prev) => prev.map((x) => (x.sig === entry.sig ? { ...x, pinned: !x.pinned } : x)));
    } else {
      setRvcItems((prev) => prev.map((x) => (x.sig === entry.sig ? { ...x, pinned: !x.pinned } : x)));
    }
  }, []);

  const saveVoice = useCallback(
    async (mode: 'create' | 'edit', draft: VoiceEditorDraft, editingItem: VoiceEntry | null) => {
      const cleanName = draft.name.trim();
      if (!cleanName) return false;
      const tags = draft.tags
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      if (mode === 'create') {
        if (!draft.file) return false;
        const proj = await voicesApi.createVaultProject(cleanName);
        const art = await voicesApi.uploadReference(proj.id, draft.file);
        const sig = art.sha256 || `${art.filename}_${art.size_bytes ?? 0}`;
        const map = readVoiceMetaMap();
        map[sig] = {
          name: cleanName,
          tags,
          promptText: draft.promptText.trim(),
          note: draft.note.trim(),
          coverIdx: draft.coverIdx,
          pinned: draft.pinned,
        };
        writeVoiceMetaMap(map);
        await loadVault();
        return true;
      }

      if (mode === 'edit' && editingItem) {
        const map = readVoiceMetaMap();
        map[editingItem.sig] = {
          ...(map[editingItem.sig] || {}),
          name: cleanName,
          tags,
          promptText: editingItem.kind === 'reference' ? draft.promptText.trim() : undefined,
          note: draft.note.trim(),
          coverIdx: draft.coverIdx,
          pinned: draft.pinned,
        };
        writeVoiceMetaMap(map);
        if (editingItem.kind === 'reference') {
          setRefItems((prev) =>
            prev.map((x) =>
              x.sig === editingItem.sig
                ? {
                    ...x,
                    displayName: cleanName,
                    tags,
                    promptText: draft.promptText.trim(),
                    note: draft.note.trim(),
                    coverIdx: draft.coverIdx,
                    pinned: draft.pinned,
                  }
                : x,
            ),
          );
        } else {
          setRvcItems((prev) =>
            prev.map((x) =>
              x.sig === editingItem.sig
                ? {
                    ...x,
                    displayName: cleanName,
                    tags,
                    note: draft.note.trim(),
                    coverIdx: draft.coverIdx,
                    pinned: draft.pinned,
                  }
                : x,
            ),
          );
        }
        return true;
      }
      return false;
    },
    [loadVault],
  );

  const deleteEntry = useCallback(
    async (entry: VoiceEntry) => {
      if (entry.kind === 'rvc') {
        await voicesApi.deleteRvcModel(entry.modelId);
      } else if (entry.standalone) {
        await voicesApi.deleteProject(entry.projectId);
      } else {
        const hidden = readHiddenVoiceSet();
        hidden.add(entry.sig);
        writeHiddenVoiceSet(hidden);
        setHiddenCount(hidden.size);
      }
      await loadVault();
    },
    [loadVault],
  );

  const restoreHidden = useCallback(() => {
    writeHiddenVoiceSet(new Set());
    setHiddenCount(0);
    void loadVault();
  }, [loadVault]);

  const recordImportedRvcDisplayName = useCallback((modelId: string, displayName: string) => {
    const map = readVoiceMetaMap();
    map[`rvc:${modelId}`] = { ...(map[`rvc:${modelId}`] || {}), name: displayName };
    writeVoiceMetaMap(map);
  }, []);

  const filtered = useMemo(() => {
    const allEntries: VoiceEntry[] =
      category === 'reference'
        ? refItems
        : category === 'rvc'
        ? rvcItems
        : [...refItems, ...rvcItems];

    return allEntries
      .filter((v) => {
        if (onlyPinned && !v.pinned) return false;
        if (onlyShort && (v.kind !== 'reference' || v.durationSec > 30)) return false;
        const q = query.trim().toLowerCase();
        if (!q) return true;
        const extra = v.kind === 'reference' ? v.promptText : `${v.modelId} ${v.indexModelId ?? ''}`;
        return `${v.displayName} ${v.filename} ${v.tags.join(' ')} ${v.note} ${extra}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.displayName.localeCompare(b.displayName, 'zh-CN');
        if (sortBy === 'duration') {
          const da = a.kind === 'reference' ? a.durationSec : 9999;
          const db = b.kind === 'reference' ? b.durationSec : 9999;
          return da - db;
        }
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (a.kind !== b.kind) return a.kind === 'reference' ? -1 : 1;
        if (a.kind === 'reference' && b.kind === 'reference') {
          return (b.createdAt || '').localeCompare(a.createdAt || '');
        }
        return a.displayName.localeCompare(b.displayName, 'zh-CN');
      });
  }, [category, onlyPinned, onlyShort, query, refItems, rvcItems, sortBy]);

  return {
    refItems,
    rvcItems,
    rvcBaseReady,
    loading,
    category,
    setCategory,
    onlyPinned,
    setOnlyPinned,
    onlyShort,
    setOnlyShort,
    query,
    setQuery,
    sortBy,
    setSortBy,
    playingId,
    hiddenCount,
    filtered,
    totalCount: refItems.length + rvcItems.length,
    loadVault,
    togglePlay,
    togglePin,
    saveVoice,
    deleteEntry,
    restoreHidden,
    recordImportedRvcDisplayName,
  };
}
