import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderOpen, Plus, RefreshCw, Upload } from 'lucide-react';
import { ModelImportModal } from '@/components/ui/ModelImportModal';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { useSettingsStore } from '@/stores/settingsStore';
import { openFolderDesktop } from '@/utils/desktopBridge';
import { VoiceCard } from '../components/VoiceCard';
import { VoiceEditorModal } from '../components/VoiceEditorModal';
import { VoiceFilterBar } from '../components/VoiceFilterBar';
import { useVoiceVault } from '../hooks/useVoiceVault';
import type { VoiceEditorDraft, VoiceEntry } from '../types';

const EMPTY_DRAFT: VoiceEditorDraft = {
  file: null,
  name: '',
  tags: '',
  promptText: '',
  note: '',
  coverIdx: 0,
  pinned: false,
};

export const VoicesPage: React.FC = () => {
  const navigate = useNavigate();
  const { storagePaths, runtime } = useSettingsStore();
  const vault = useVoiceVault();

  const [pendingDelete, setPendingDelete] = useState<VoiceEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showRvcImport, setShowRvcImport] = useState(false);

  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingItem, setEditingItem] = useState<VoiceEntry | null>(null);
  const [draft, setDraft] = useState<VoiceEditorDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);

  const rvcModelDir = `${storagePaths?.model_root || runtime.model_root || 'models/downloads'}\\rvc`;

  const openCreateModal = () => {
    setModalMode('create');
    setEditingItem(null);
    setDraft({ ...EMPTY_DRAFT, coverIdx: vault.refItems.length % 3 });
  };

  const openEditModal = (entry: VoiceEntry) => {
    setModalMode('edit');
    setEditingItem(entry);
    setDraft({
      file: null,
      name: entry.displayName,
      tags: entry.tags.join(', '),
      promptText: entry.kind === 'reference' ? entry.promptText : '',
      note: entry.note,
      coverIdx: entry.coverIdx,
      pinned: entry.pinned,
    });
  };

  const handleSaveModal = async () => {
    if (!modalMode) return;
    setSaving(true);
    try {
      const ok = await vault.saveVoice(modalMode, draft, editingItem);
      if (ok) setModalMode(null);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await vault.deleteEntry(pendingDelete);
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>音色库</span>
          <span className="slash-sep">/</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            共 {vault.totalCount} 个音色 · 参考干声 {vault.refItems.length} 个（Seed-VC / 配音 / 实时）· RVC 模型{' '}
            {vault.rvcItems.length} 个
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {vault.hiddenCount > 0 && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 28, fontSize: 11.5 }}
              onClick={vault.restoreHidden}
            >
              恢复已移除 ({vault.hiddenCount})
            </button>
          )}
          <button type="button" className="btn" style={{ height: 28 }} onClick={() => setShowRvcImport(true)}>
            <Upload size={13} /> 导入 RVC 模型
          </button>
          <button type="button" className="btn" style={{ height: 28 }} onClick={() => void vault.loadVault()}>
            <RefreshCw size={13} /> 重新汇总
          </button>
          <button type="button" className="btn btn-primary" style={{ height: 28 }} onClick={openCreateModal}>
            <Plus size={14} /> 新建参考音色
          </button>
        </div>
      </div>

      <VoiceFilterBar
        category={vault.category}
        totalCount={vault.totalCount}
        refCount={vault.refItems.length}
        rvcCount={vault.rvcItems.length}
        query={vault.query}
        onlyPinned={vault.onlyPinned}
        onlyShort={vault.onlyShort}
        sortBy={vault.sortBy}
        onCategoryChange={(cat) => {
          vault.setCategory(cat);
          if (cat === 'rvc') vault.setOnlyShort(false);
        }}
        onQueryChange={vault.setQuery}
        onTogglePinned={() => vault.setOnlyPinned((v) => !v)}
        onToggleShort={() => vault.setOnlyShort((v) => !v)}
        onSortByChange={vault.setSortBy}
      />

      <div className="scroll-page">
        {vault.loading && vault.totalCount === 0 ? (
          <div className="studio-panel" style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
            正在扫描音色库…
          </div>
        ) : vault.category === 'rvc' && vault.rvcItems.length === 0 ? (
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
              把你训练或收集的 RVC <span className="mono">.pth</span>（和可选的 <span className="mono">.index</span>{' '}
              特征索引）放入目录：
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
              {!vault.rvcBaseReady && (
                <button type="button" className="btn" onClick={() => navigate('/models')}>
                  前往模型管理下载 RVC 基础资源
                </button>
              )}
            </div>
          </div>
        ) : vault.filtered.length === 0 ? (
          <div className="studio-panel" style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
            {vault.totalCount === 0
              ? '暂无音色 — 点击右上角「新建参考音色」上传干声，或往 RVC 目录放入 .pth 模型即可开始管理。'
              : '没有匹配当前分类与筛选条件的音色。'}
          </div>
        ) : (
          <div className="vault-grid">
            {vault.filtered.map((entry) => (
              <VoiceCard
                key={entry.sig}
                entry={entry}
                playing={entry.kind === 'reference' && vault.playingId === entry.artifactId}
                rvcModelDir={rvcModelDir}
                onTogglePlay={vault.togglePlay}
                onTogglePin={vault.togglePin}
                onEdit={openEditModal}
                onRequestDelete={setPendingDelete}
                onNavigate={navigate}
              />
            ))}
          </div>
        )}
      </div>

      <VoiceEditorModal
        mode={modalMode}
        editingItem={editingItem}
        draft={draft}
        saving={saving}
        onUpdateDraft={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
        onClose={() => setModalMode(null)}
        onSave={() => void handleSaveModal()}
      />

      <ModelImportModal
        open={showRvcImport}
        defaultEngine="rvc"
        lockEngine
        onClose={() => setShowRvcImport(false)}
        onImported={async ({ model, displayName }) => {
          if (model?.id && displayName) {
            vault.recordImportedRvcDisplayName(model.id, displayName);
          }
          vault.setCategory('rvc');
          await vault.loadVault();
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
