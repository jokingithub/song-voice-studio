import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Pencil, Play, Plus, RefreshCw, Square, Star, Trash2, X } from 'lucide-react';
import { studioApi } from '@/api/client';
import { ConfirmModal } from '@/components/ConfirmModal';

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

interface VaultEntry {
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
  const [items, setItems] = useState<VaultEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'pinned' | 'short'>('all');
  const [sortBy, setSortBy] = useState<'default' | 'duration' | 'name'>('default');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [hiddenCount, setHiddenCount] = useState(() => readHiddenSet().size);
  const [pendingDelete, setPendingDelete] = useState<VaultEntry | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Create / Edit modal state
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingItem, setEditingItem] = useState<VaultEntry | null>(null);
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

  const loadVault = useCallback(async () => {
    setLoading(true);
    try {
      const { items: projects } = await studioApi.listProjects(1, 40);
      const metaMap = readMetaMap();
      const hidden = readHiddenSet();
      setHiddenCount(hidden.size);
      const seen = new Set<string>();
      const collected: VaultEntry[] = [];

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
            collected.push({
              sig,
              artifactId: a.id,
              projectId: proj.id,
              projectName: proj.name,
              filename: a.filename,
              displayName: (meta.name || '').trim() || fallbackName || a.filename,
              tags: Array.isArray(meta.tags) ? meta.tags : [],
              promptText: meta.promptText || '',
              note: meta.note || '',
              coverIdx: typeof meta.coverIdx === 'number' ? meta.coverIdx : collected.length % 3,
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
      setItems(collected);
    } catch {
      setItems([]);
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

  const togglePlay = (v: VaultEntry) => {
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

  const togglePin = (v: VaultEntry) => {
    const map = readMetaMap();
    map[v.sig] = { ...(map[v.sig] || {}), pinned: !v.pinned };
    writeMetaMap(map);
    setItems((prev) => prev.map((x) => (x.sig === v.sig ? { ...x, pinned: !x.pinned } : x)));
  };

  const openCreateModal = () => {
    setModalMode('create');
    setEditingItem(null);
    setFormFile(null);
    setFormName('');
    setFormTags('');
    setFormPrompt('');
    setFormNote('');
    setFormCover(items.length % 3);
    setFormPinned(false);
  };

  const openEditModal = (v: VaultEntry) => {
    setModalMode('edit');
    setEditingItem(v);
    setFormFile(null);
    setFormName(v.displayName);
    setFormTags(v.tags.join(', '));
    setFormPrompt(v.promptText);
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
          promptText: formPrompt.trim(),
          note: formNote.trim(),
          coverIdx: formCover,
          pinned: formPinned,
        };
        writeMetaMap(map);
        setItems((prev) =>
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
      if (pendingDelete.standalone) {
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

  const filtered = items
    .filter((v) => {
      if (filter === 'pinned' && !v.pinned) return false;
      if (filter === 'short' && v.durationSec > 30) return false;
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return `${v.displayName} ${v.filename} ${v.tags.join(' ')} ${v.note} ${v.promptText}`
        .toLowerCase()
        .includes(q);
    })
    .sort((a, b) => {
      if (sortBy === 'duration') return a.durationSec - b.durationSec;
      if (sortBy === 'name') return a.displayName.localeCompare(b.displayName, 'zh-CN');
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>音色库</span>
          <span className="slash-sep">/</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            显示 {filtered.length} / 共 {items.length} 个音色 · 全站通用（歌曲 / 实时 / 配音）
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
          <button type="button" className="btn" style={{ height: 28 }} onClick={() => void loadVault()}>
            <RefreshCw size={13} /> 重新汇总
          </button>
          <button type="button" className="btn btn-primary" style={{ height: 28 }} onClick={openCreateModal}>
            <Plus size={14} /> 新建音色
          </button>
        </div>
      </div>

      <div className="filter-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 240, flexWrap: 'wrap' }}>
          <input
            className="field-input"
            style={{ maxWidth: 280, height: 28 }}
            placeholder="搜索名称、标签、原文件名、备注..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="seg">
            {(
              [
                ['all', '全部'],
                ['pinned', '收藏置顶'],
                ['short', '适合配音 ≤30s'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`seg-item ${filter === k ? 'active' : ''}`}
                onClick={() => setFilter(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>排序</span>
          <select
            className="field-select"
            style={{ width: 136, height: 28, fontSize: 11.5 }}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'default' | 'duration' | 'name')}
          >
            <option value="default">收藏优先 · 最新</option>
            <option value="duration">时长由短到长</option>
            <option value="name">名称 A–Z</option>
          </select>
        </div>
      </div>

      <div className="scroll-page">
        {loading && items.length === 0 ? (
          <div className="studio-panel" style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
            正在扫描音色库…
          </div>
        ) : filtered.length === 0 ? (
          <div className="studio-panel" style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
            {items.length === 0 ? '暂无参考音色 — 点击右上角「新建音色」上传干声即可开始管理。' : '没有匹配当前筛选条件的音色。'}
          </div>
        ) : (
          <div className="vault-grid">
            {filtered.map((v) => {
              const playing = playingId === v.artifactId;
              return (
                <article key={v.sig} className="vault-card">
                  <div style={{ position: 'relative', height: 132, background: 'var(--bg-well)', overflow: 'hidden' }}>
                    <img
                      src={VOICE_COVERS[v.coverIdx % VOICE_COVERS.length]}
                      alt=""
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                    <span
                      className="chip mono"
                      style={{ position: 'absolute', top: 9, left: 9, background: 'rgba(10,10,12,0.82)' }}
                    >
                      {v.durationSec} 秒{v.durationSec > 30 ? ' · 偏长' : ''}
                    </span>
                    <div style={{ position: 'absolute', top: 9, right: 9, display: 'flex', gap: 5 }}>
                      <button
                        type="button"
                        className={`vault-icon-btn ${v.pinned ? 'pinned' : ''}`}
                        title={v.pinned ? '取消置顶' : '收藏置顶'}
                        onClick={() => togglePin(v)}
                      >
                        <Star size={12} fill={v.pinned ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        type="button"
                        className="vault-icon-btn"
                        title="编辑名称 / 标签 / 参考原文"
                        onClick={() => openEditModal(v)}
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        className="vault-icon-btn danger"
                        title={v.standalone ? '彻底删除该音色' : '从音色库移除'}
                        onClick={() => setPendingDelete(v)}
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
                        title={`${v.displayName}（原文件：${v.filename}）`}
                      >
                        {v.displayName}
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
                        {v.sampleRate} · {v.sizeKb} KB · {v.note || v.filename}
                      </div>
                    </div>

                    {(v.tags.length > 0 || v.promptText) && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                        {v.tags.slice(0, 4).map((tg) => (
                          <span key={tg} className="chip" style={{ fontSize: 10.5 }}>
                            {tg}
                          </span>
                        ))}
                        {v.promptText && (
                          <span className="chip" style={{ fontSize: 10.5, color: 'var(--accent-amber)' }}>
                            已配原文
                          </span>
                        )}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 6, marginTop: 'auto', paddingTop: 4 }}>
                      <button type="button" className="btn" onClick={() => togglePlay(v)}>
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
                {modalMode === 'create' ? '新建参考音色' : '编辑音色信息'}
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
                  placeholder="例如：女声, 御姐, 旁白"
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

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title={pendingDelete?.standalone ? '彻底删除音色' : '从音色库移除'}
        message={
          pendingDelete?.standalone
            ? `确定要删除音色「${pendingDelete.displayName}」及其音频文件吗？`
            : `确定要从音色库移除「${pendingDelete?.displayName ?? ''}」吗？`
        }
        detail={
          pendingDelete?.standalone
            ? '此操作会同时删除本地独立音色记录与对应音频文件，无法撤销。'
            : '原工程内的音频文件不会被删除，随时可在右上角「恢复已移除」找回。'
        }
        confirmLabel={pendingDelete?.standalone ? '彻底删除' : '确认移除'}
        danger
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
