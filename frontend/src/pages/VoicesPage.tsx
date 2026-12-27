import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderOpen, Pencil, Play, Plus, RefreshCw, Square, Star, Trash2, Upload, X } from 'lucide-react';
import { studioApi } from '@/api/client';
import type { ModelItem } from '@/types/api';
import { useSettingsStore } from '@/stores/settingsStore';
import { openFolderDesktop } from '@/utils/desktopBridge';
import { ConfirmModal } from '@/components/ConfirmModal';
import { ModelImportModal } from '@/components/ModelImportModal';

const LS_VOICE_META = 'svs_voice_meta_v1';
const LS_VOICE_HIDDEN = 'svs_voice_hidden_v1';
const VOICE_COVERS = [
  '/assets/voice-cover-amber.jpg',
  '/assets/voice-cover-cyan.jpg',
  '/assets/voice-cover-violet.jpg',
];
const PRESET_TAGS = ['女声', '男声', '御姐', '少年', '温柔', '磁性', '旁白', '唱歌', '清亮'];

interface VoiceMeta {
  name?: string;
  tags?: string[];
  promptText?: string;
  note?: string;
  coverIdx?: number;
  pinned?: boolean;
}

interface ReferenceVoiceEntry {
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

interface RvcVoiceEntry {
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

type VoiceEntry = ReferenceVoiceEntry | RvcVoiceEntry;

function readMetaMap(): Record<string, VoiceMeta> {
  try {
    return JSON.parse(localStorage.getItem(LS_VOICE_META) || '{}') || {};
  } catch {
    return {};
  }
}

function writeMetaMap(map: Record<string, VoiceMeta>) {
  try {
    localStorage.setItem(LS_VOICE_META, JSON.stringify(map));
  } catch {}
}

function readHiddenSet(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(LS_VOICE_HIDDEN) || '[]') || []);
  } catch {
    return new Set();
  }
}

function writeHiddenSet(s: Set<string>) {
  try {
    localStorage.setItem(LS_VOICE_HIDDEN, JSON.stringify(Array.from(s)));
  } catch {}
}

export const VoicesPage: React.FC = () => {
  const navigate = useNavigate();
  const { storagePaths, runtime } = useSettingsStore();

  const [refItems, setRefItems] = useState<ReferenceVoiceEntry[]>([]);
  const [rvcItems, setRvcItems] = useState<RvcVoiceEntry[]>([]);
  const [rvcBaseReady, setRvcBaseReady] = useState(true);
  const [loading, setLoading] = useState(true);

  const [category, setCategory] = useState<'all' | 'reference' | 'rvc'>('all');
  const [onlyPinned, setOnlyPinned] = useState(false);
  const [onlyShort, setOnlyShort] = useState(false);
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'duration' | 'name'>('default');

  const [playingId, setPlayingId] = useState<string | null>(null);
  const [hiddenCount, setHiddenCount] = useState(() => readHiddenSet().size);
  const [pendingDelete, setPendingDelete] = useState<VoiceEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showRvcImport, setShowRvcImport] = useState(false);

  // Create / Edit modal state
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingItem, setEditingItem] = useState<VoiceEntry | null>(null);
  const [formFile, setFormFile] = useState<File | null>(null);
  const [formName, setFormName] = useState('');
  const [formTags, setFormTags] = useState('');
  const [formPrompt, setFormPrompt] = useState('');
  const [formNote, setFormNote] = useState('');
  const [formCover, setFormCover] = useState(0);
  const [formPinned, setFormPinned] = useState(false);
  const [saving, setSaving] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const rvcModelDir = `${storagePaths?.model_root || runtime.model_root || 'models/downloads'}\\rvc`;

  const loadVault = useCallback(async () => {
    setLoading(true);
    try {
      const [{ items: projects }, catalogModels] = await Promise.all([
        studioApi.listProjects(1, 40),
        studioApi.listModelCatalog('rvc').catch(() => null),
      ]);

      const metaMap = readMetaMap();
      const hidden = readHiddenSet();
      setHiddenCount(hidden.size);

      // 1. Collect Reference dry-vocal voices
      const seen = new Set<string>();
      const collectedRefs: ReferenceVoiceEntry[] = [];
      await Promise.allSettled(
        projects.map(async (proj) => {
          const arts = await studioApi.listArtifacts(proj.id);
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
              downloadUrl: studioApi.artifactDownloadUrl(a.id),
            });
          }
        }),
      );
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
      setRefItems([]);
      setRvcItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadVault();
    return () => {
      audioRef.current?.pause();
    };
  }, [loadVault]);

  const togglePlay = (v: ReferenceVoiceEntry) => {
    if (playingId === v.artifactId) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.onended = () => setPlayingId(null);
    }
    audioRef.current.src = v.downloadUrl;
    void audioRef.current.play().then(() => setPlayingId(v.artifactId)).catch(() => setPlayingId(null));
  };

  const togglePin = (entry: VoiceEntry) => {
    const map = readMetaMap();
    map[entry.sig] = { ...(map[entry.sig] || {}), pinned: !entry.pinned };
    writeMetaMap(map);
    if (entry.kind === 'reference') {
      setRefItems((prev) => prev.map((x) => (x.sig === entry.sig ? { ...x, pinned: !x.pinned } : x)));
    } else {
      setRvcItems((prev) => prev.map((x) => (x.sig === entry.sig ? { ...x, pinned: !x.pinned } : x)));
    }
  };

  const openCreateModal = () => {
    setModalMode('create');
    setEditingItem(null);
    setFormFile(null);
    setFormName('');
    setFormTags('');
    setFormPrompt('');
    setFormNote('');
    setFormCover(refItems.length % 3);
    setFormPinned(false);
  };

  const openEditModal = (v: VoiceEntry) => {
    setModalMode('edit');
    setEditingItem(v);
    setFormFile(null);
    setFormName(v.displayName);
    setFormTags(v.tags.join(', '));
    setFormPrompt(v.kind === 'reference' ? v.promptText : '');
    setFormNote(v.note);
    setFormCover(v.coverIdx);
    setFormPinned(v.pinned);
  };

  const handleSaveModal = async () => {
    const cleanName = formName.trim();
    if (!cleanName) return;
    const tags = formTags
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      if (modalMode === 'create') {
        if (!formFile) return;
        const proj = await studioApi.createProject(`音色库 · ${cleanName}`, 'song_conversion');
        const art = await studioApi.uploadReference(proj.id, formFile);
        const sig = art.sha256 || `${art.filename}_${art.size_bytes ?? 0}`;
        const map = readMetaMap();
        map[sig] = {
          name: cleanName,
          tags,
          promptText: formPrompt.trim(),
          note: formNote.trim(),
          coverIdx: formCover,
          pinned: formPinned,
        };
        writeMetaMap(map);
        setModalMode(null);
        await loadVault();
      } else if (modalMode === 'edit' && editingItem) {
        const map = readMetaMap();
        map[editingItem.sig] = {
          ...(map[editingItem.sig] || {}),
          name: cleanName,
          tags,
          promptText: editingItem.kind === 'reference' ? formPrompt.trim() : undefined,
          note: formNote.trim(),
          coverIdx: formCover,
          pinned: formPinned,
        };
        writeMetaMap(map);
        if (editingItem.kind === 'reference') {
          setRefItems((prev) =>
            prev.map((x) =>
              x.sig === editingItem.sig
                ? {
                    ...x,
                    displayName: cleanName,
                    tags,
                    promptText: formPrompt.trim(),
                    note: formNote.trim(),
                    coverIdx: formCover,
                    pinned: formPinned,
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
                    note: formNote.trim(),
                    coverIdx: formCover,
                    pinned: formPinned,
                  }
                : x,
            ),
          );
        }
        setModalMode(null);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      if (pendingDelete.kind === 'rvc') {
        await studioApi.deleteRvcModel(pendingDelete.modelId);
      } else if (pendingDelete.standalone) {
        await studioApi.deleteProject(pendingDelete.projectId);
      } else {
        const hidden = readHiddenSet();
        hidden.add(pendingDelete.sig);
        writeHiddenSet(hidden);
        setHiddenCount(hidden.size);
      }
      setPendingDelete(null);
      await loadVault();
    } finally {
      setDeleting(false);
    }
  };

  const allEntries: VoiceEntry[] =
    category === 'reference'
      ? refItems
      : category === 'rvc'
      ? rvcItems
      : [...refItems, ...rvcItems];

  const filtered = allEntries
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

  const totalCount = refItems.length + rvcItems.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>音色库</span>
          <span className="slash-sep">/</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            共 {totalCount} 个音色 · 参考干声 {refItems.length} 个（Seed-VC / 配音 / 实时）· RVC 模型 {rvcItems.length} 个
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {hiddenCount > 0 && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 28, fontSize: 11.5 }}
              onClick={() => {
                writeHiddenSet(new Set());
                setHiddenCount(0);
                void loadVault();
              }}
            >
              恢复已移除 ({hiddenCount})
            </button>
          )}
          <button
            type="button"
            className="btn"
            style={{ height: 28 }}
            onClick={() => setShowRvcImport(true)}
          >
            <Upload size={13} /> 导入 RVC 模型
          </button>
          <button type="button" className="btn" style={{ height: 28 }} onClick={() => void loadVault()}>
            <RefreshCw size={13} /> 重新汇总
          </button>
          <button type="button" className="btn btn-primary" style={{ height: 28 }} onClick={openCreateModal}>
            <Plus size={14} /> 新建参考音色
          </button>
        </div>
      </div>

      {/* Category & Filter Bar */}
      <div className="filter-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 260, flexWrap: 'wrap' }}>
          {/* Primary Category Segmented Switch */}
          <div className="seg" role="tablist" aria-label="音色分类">
            <button
              type="button"
              className={`seg-item ${category === 'all' ? 'active' : ''}`}
              onClick={() => setCategory('all')}
            >
              全部 ({totalCount})
            </button>
            <button
              type="button"
              className={`seg-item ${category === 'reference' ? 'active' : ''}`}
              onClick={() => setCategory('reference')}
            >
              参考干声 · 通用 ({refItems.length})
            </button>
            <button
              type="button"
              className={`seg-item ${category === 'rvc' ? 'active' : ''}`}
              onClick={() => {
                setCategory('rvc');
                setOnlyShort(false);
              }}
            >
              RVC 模型音色 ({rvcItems.length})
            </button>
          </div>

          <input
            className="field-input"
            style={{ maxWidth: 230, height: 28 }}
            placeholder="搜索名称、标签、文件名..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          <button
            type="button"
            className="chip"
            style={{
              height: 26,
              cursor: 'pointer',
              borderColor: onlyPinned ? 'var(--accent-amber)' : undefined,
              color: onlyPinned ? 'var(--accent-amber)' : undefined,
            }}
            onClick={() => setOnlyPinned((v) => !v)}
          >
            ★ 收藏置顶
          </button>

          {category !== 'rvc' && (
            <button
              type="button"
              className="chip"
              style={{
                height: 26,
                cursor: 'pointer',
                borderColor: onlyShort ? 'var(--accent-cyan)' : undefined,
                color: onlyShort ? 'var(--accent-cyan)' : undefined,
              }}
              onClick={() => setOnlyShort((v) => !v)}
            >
              适合配音 ≤30s
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>排序</span>
          <select
            className="field-select"
            style={{ width: 132, height: 28, fontSize: 11.5 }}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'default' | 'duration' | 'name')}
          >
            <option value="default">收藏优先 · 分类</option>
            <option value="duration">时长由短到长</option>
            <option value="name">名称 A–Z</option>
          </select>
        </div>
      </div>

      <div className="scroll-page">
        {loading && totalCount === 0 ? (
          <div className="studio-panel" style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
            正在扫描音色库…
          </div>
        ) : category === 'rvc' && rvcItems.length === 0 ? (
          <div
            className="studio-panel"
            style={{
              padding: '40px 24px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 12,
              maxWidth: 640,
              margin: '24px auto',
            }}
          >
            <div style={{ fontSize: 14.5, fontWeight: 600 }}>暂未检测到本地 RVC 模型音色（.pth）</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              把你训练或收集的 RVC <span className="mono">.pth</span>（和可选的 <span className="mono">.index</span> 特征索引）放入目录：
              <div className="mono selectable" style={{ marginTop: 6, color: 'var(--text-primary)' }}>
                {rvcModelDir}
              </div>
              放好后点「重新汇总」，即可在这里管理名称/标签，并在歌曲工作台直接切换使用。
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button type="button" className="btn btn-primary" onClick={() => setShowRvcImport(true)}>
                <Upload size={13} /> 直接导入 RVC 模型（.pth / .zip）
              </button>
              <button type="button" className="btn" onClick={() => void openFolderDesktop(rvcModelDir)}>
                <FolderOpen size={13} /> 打开 RVC 目录
              </button>
              {!rvcBaseReady && (
                <button type="button" className="btn" onClick={() => navigate('/models')}>
                  前往模型管理下载 RVC 基础资源
                </button>
              )}
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="studio-panel" style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
            {totalCount === 0
              ? '暂无音色 — 点击右上角「新建参考音色」上传干声，或往 RVC 目录放入 .pth 模型即可开始管理。'
              : '没有匹配当前分类与筛选条件的音色。'}
          </div>
        ) : (
          <div className="vault-grid">
            {filtered.map((entry) => {
              if (entry.kind === 'reference') {
                const playing = playingId === entry.artifactId;
                return (
                  <article key={entry.sig} className="vault-card">
                    <div style={{ position: 'relative', height: 132, background: 'var(--bg-well)', overflow: 'hidden' }}>
                      <img
                        src={VOICE_COVERS[entry.coverIdx % VOICE_COVERS.length]}
                        alt=""
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      />
                      <span
                        className="chip mono"
                        style={{ position: 'absolute', top: 9, left: 9, background: 'rgba(10,10,12,0.82)', color: 'var(--accent-cyan)' }}
                      >
                        参考干声 · {entry.durationSec} 秒{entry.durationSec > 30 ? ' · 偏长' : ''}
                      </span>
                      <div style={{ position: 'absolute', top: 9, right: 9, display: 'flex', gap: 5 }}>
                        <button
                          type="button"
                          className={`vault-icon-btn ${entry.pinned ? 'pinned' : ''}`}
                          title={entry.pinned ? '取消置顶' : '收藏置顶'}
                          onClick={() => togglePin(entry)}
                        >
                          <Star size={12} fill={entry.pinned ? 'currentColor' : 'none'} />
                        </button>
                        <button
                          type="button"
                          className="vault-icon-btn"
                          title="编辑名称 / 标签 / 参考原文"
                          onClick={() => openEditModal(entry)}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="vault-icon-btn danger"
                          title={entry.standalone ? '彻底删除该音色' : '从音色库移除'}
                          onClick={() => setPendingDelete(entry)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    <div style={{ padding: '12px 13px', display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
                      <div>
                        <div
                          style={{
                            fontSize: 13.5,
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={`${entry.displayName}（原文件：${entry.filename}）`}
                        >
                          {entry.displayName}
                        </div>
                        <div
                          className="mono"
                          style={{
                            fontSize: 10.5,
                            color: 'var(--text-muted)',
                            marginTop: 2,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {entry.sampleRate} · {entry.sizeKb} KB · {entry.note || entry.filename}
                        </div>
                      </div>

                      {(entry.tags.length > 0 || entry.promptText) && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                          {entry.tags.slice(0, 4).map((tg) => (
                            <span key={tg} className="chip" style={{ fontSize: 10.5 }}>
                              {tg}
                            </span>
                          ))}
                          {entry.promptText && (
                            <span className="chip" style={{ fontSize: 10.5, color: 'var(--accent-amber)' }}>
                              已配原文
                            </span>
                          )}
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: 6, marginTop: 'auto', paddingTop: 4 }}>
                        <button type="button" className="btn" onClick={() => togglePlay(entry)}>
                          {playing ? <Square size={12} /> : <Play size={12} />} {playing ? '停止' : '试听'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ flex: 1 }}
                          onClick={() => navigate('/projects')}
                        >
                          歌曲
                        </button>
                        <button type="button" className="btn" onClick={() => navigate('/dubbing')}>
                          配音
                        </button>
                        <button type="button" className="btn" onClick={() => navigate('/realtime')}>
                          实时
                        </button>
                      </div>
                    </div>
                  </article>
                );
              }

              // RVC Model Voice Card
              const ready = entry.status === 'ready';
              return (
                <article key={entry.sig} className="vault-card">
                  <div style={{ position: 'relative', height: 132, background: 'var(--bg-well)', overflow: 'hidden' }}>
                    <img
                      src={VOICE_COVERS[entry.coverIdx % VOICE_COVERS.length]}
                      alt=""
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                    <span
                      className="chip mono"
                      style={{ position: 'absolute', top: 9, left: 9, background: 'rgba(10,10,12,0.82)', color: 'var(--accent-emerald)' }}
                    >
                      <span className={`status-dot ${ready ? 'green' : ''}`} />
                      RVC 模型{ready ? '' : ' · 待就绪'}
                    </span>
                    <div style={{ position: 'absolute', top: 9, right: 9, display: 'flex', gap: 5 }}>
                      <button
                        type="button"
                        className={`vault-icon-btn ${entry.pinned ? 'pinned' : ''}`}
                        title={entry.pinned ? '取消置顶' : '收藏置顶'}
                        onClick={() => togglePin(entry)}
                      >
                        <Star size={12} fill={entry.pinned ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        type="button"
                        className="vault-icon-btn"
                        title="编辑名称 / 标签 / 备注"
                        onClick={() => openEditModal(entry)}
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        className="vault-icon-btn danger"
                        title="彻底删除该 RVC 模型文件"
                        onClick={() => setPendingDelete(entry)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  <div style={{ padding: '12px 13px', display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
                    <div>
                      <div
                        style={{
                          fontSize: 13.5,
                          fontWeight: 600,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={`${entry.displayName}（模型文件：${entry.filename}）`}
                      >
                        {entry.displayName}
                      </div>
                      <div
                        className="mono"
                        style={{
                          fontSize: 10.5,
                          color: 'var(--text-muted)',
                          marginTop: 2,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {entry.sampleRate} · {entry.sizeMb} · {entry.note || entry.filename}
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      <span
                        className="chip"
                        style={{
                          fontSize: 10.5,
                          color: entry.indexModelId ? 'var(--accent-violet)' : 'var(--text-muted)',
                        }}
                      >
                        {entry.indexModelId ? '含 .index 索引' : '无 .index 索引'}
                      </span>
                      {entry.tags.slice(0, 3).map((tg) => (
                        <span key={tg} className="chip" style={{ fontSize: 10.5 }}>
                          {tg}
                        </span>
                      ))}
                    </div>

                    <div style={{ display: 'flex', gap: 6, marginTop: 'auto', paddingTop: 4 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ flex: 1 }}
                        onClick={() => navigate('/projects')}
                      >
                        用于歌曲（RVC）
                      </button>
                      <button
                        type="button"
                        className="btn"
                        title="打开 RVC 模型目录"
                        onClick={() => void openFolderDesktop(rvcModelDir)}
                      >
                        <FolderOpen size={12} />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Voice Modal */}
      {modalMode && (
        <div
          className="crop-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) setModalMode(null);
          }}
        >
          <div className="crop-dialog" style={{ width: 'min(520px, 100%)' }} role="dialog" aria-modal="true">
            <div className="crop-header">
              <div style={{ fontSize: 14, fontWeight: 600 }}>
                {modalMode === 'create'
                  ? '新建参考音色'
                  : editingItem?.kind === 'rvc'
                  ? '编辑 RVC 模型音色信息'
                  : '编辑参考音色信息'}
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ height: 26, padding: '0 7px' }}
                onClick={() => setModalMode(null)}
              >
                <X size={14} />
              </button>
            </div>

            <div className="crop-body" style={{ gap: 12 }}>
              {modalMode === 'create' && (
                <div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
                    参考干声文件（推荐 5–15 秒 WAV / MP3）
                  </div>
                  <div
                    className="studio-well"
                    style={{
                      padding: '9px 11px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      cursor: 'pointer',
                    }}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {formFile ? formFile.name : '点击选择本地音频文件'}
                    </span>
                    <span className="chip">选择文件</span>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      setFormFile(f);
                      if (f && !formName.trim()) setFormName(f.name.replace(/\.[^.]+$/, ''));
                    }}
                  />
                </div>
              )}

              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>音色名称</div>
                <input
                  className="field-input"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="例如：御姐音 · 鹤纪"
                />
              </div>

              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>标签（逗号或空格分隔）</div>
                <input
                  className="field-input"
                  value={formTags}
                  onChange={(e) => setFormTags(e.target.value)}
                  placeholder="例如：女声, 御姐, 唱歌"
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
                  {PRESET_TAGS.map((tg) => {
                    const active = formTags.split(/[,，\s]+/).includes(tg);
                    return (
                      <button
                        key={tg}
                        type="button"
                        className="chip"
                        style={{
                          cursor: 'pointer',
                          borderColor: active ? 'var(--accent-amber)' : undefined,
                          color: active ? 'var(--accent-amber)' : undefined,
                        }}
                        onClick={() => {
                          const cur = formTags
                            .split(/[,，\s]+/)
                            .map((s) => s.trim())
                            .filter(Boolean);
                          const next = cur.includes(tg) ? cur.filter((x) => x !== tg) : [...cur, tg];
                          setFormTags(next.join(', '));
                        }}
                      >
                        {tg}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(modalMode === 'create' || editingItem?.kind === 'reference') && (
                <div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
                    参考音频原文（选填，用于文本配音零样本克隆）
                  </div>
                  <input
                    className="field-input"
                    value={formPrompt}
                    onChange={(e) => setFormPrompt(e.target.value)}
                    placeholder="填写参考干声中的台词原文..."
                  />
                </div>
              )}

              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>备注说明</div>
                <input
                  className="field-input"
                  value={formNote}
                  onChange={(e) => setFormNote(e.target.value)}
                  placeholder="例如：适合抒情慢歌"
                />
              </div>

              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>封面质感</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                  {VOICE_COVERS.map((src, idx) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setFormCover(idx)}
                      style={{
                        height: 52,
                        padding: 0,
                        borderRadius: 6,
                        overflow: 'hidden',
                        border: formCover === idx ? '1.5px solid var(--accent-amber)' : '1px solid var(--border-subtle)',
                        cursor: 'pointer',
                      }}
                    >
                      <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="crop-footer">
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input type="checkbox" checked={formPinned} onChange={(e) => setFormPinned(e.target.checked)} /> 收藏置顶
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setModalMode(null)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={saving || !formName.trim() || (modalMode === 'create' && !formFile)}
                  onClick={() => void handleSaveModal()}
                >
                  {saving ? '保存中…' : modalMode === 'create' ? '上传并保存音色' : '保存修改'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ModelImportModal
        open={showRvcImport}
        defaultEngine="rvc"
        lockEngine
        onClose={() => setShowRvcImport(false)}
        onImported={async ({ model, displayName }) => {
          if (model?.id && displayName) {
            const map = readMetaMap();
            map[`rvc:${model.id}`] = { ...(map[`rvc:${model.id}`] || {}), name: displayName };
            writeMetaMap(map);
          }
          setCategory('rvc');
          await loadVault();
        }}
      />

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.kind === 'rvc'
            ? '删除 RVC 模型音色'
            : pendingDelete?.standalone
            ? '彻底删除音色'
            : '从音色库移除'
        }
        message={
          pendingDelete?.kind === 'rvc'
            ? `确定删除 RVC 模型「${pendingDelete.displayName}」及其 .pth/.index 文件吗？`
            : pendingDelete?.standalone
            ? `确定要删除音色「${pendingDelete.displayName}」及其音频文件吗？`
            : `确定要从音色库移除「${pendingDelete?.displayName ?? ''}」吗？`
        }
        detail={
          pendingDelete?.kind === 'rvc'
            ? '将从本地 models/downloads/rvc 目录删除对应的权重和索引文件，无法撤销。'
            : pendingDelete?.standalone
            ? '此操作会同时删除本地独立音色记录与对应音频文件，无法撤销。'
            : '原工程内的音频文件不会被删除，随时可在右上角「恢复已移除」找回。'
        }
        confirmLabel={pendingDelete?.kind === 'rvc' || pendingDelete?.standalone ? '彻底删除' : '确认移除'}
        danger
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
