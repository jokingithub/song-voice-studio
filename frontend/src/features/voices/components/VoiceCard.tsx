import React from 'react';
import { FolderOpen, Pencil, Play, Square, Star, Trash2 } from 'lucide-react';
import { openFolderDesktop } from '@/utils/desktopBridge';
import { VOICE_COVERS } from '../constants';
import type { ReferenceVoiceEntry, VoiceEntry } from '../types';

export interface VoiceCardProps {
  entry: VoiceEntry;
  playing: boolean;
  rvcModelDir: string;
  onTogglePlay: (entry: ReferenceVoiceEntry) => void;
  onTogglePin: (entry: VoiceEntry) => void;
  onEdit: (entry: VoiceEntry) => void;
  onRequestDelete: (entry: VoiceEntry) => void;
  onNavigate: (path: string) => void;
}

export const VoiceCard: React.FC<VoiceCardProps> = ({
  entry,
  playing,
  rvcModelDir,
  onTogglePlay,
  onTogglePin,
  onEdit,
  onRequestDelete,
  onNavigate,
}) => {
  if (entry.kind === 'reference') {
    return (
      <article className="vault-card">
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
              onClick={() => onTogglePin(entry)}
            >
              <Star size={12} fill={entry.pinned ? 'currentColor' : 'none'} />
            </button>
            <button
              type="button"
              className="vault-icon-btn"
              title="编辑名称 / 标签 / 参考原文"
              onClick={() => onEdit(entry)}
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              className="vault-icon-btn danger"
              title={entry.standalone ? '彻底删除该音色' : '从音色库移除'}
              onClick={() => onRequestDelete(entry)}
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
            <button type="button" className="btn" onClick={() => onTogglePlay(entry)}>
              {playing ? <Square size={12} /> : <Play size={12} />} {playing ? '停止' : '试听'}
            </button>
            <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => onNavigate('/projects')}>
              歌曲
            </button>
            <button type="button" className="btn" onClick={() => onNavigate('/dubbing')}>
              配音
            </button>
            <button type="button" className="btn" onClick={() => onNavigate('/realtime')}>
              实时
            </button>
          </div>
        </div>
      </article>
    );
  }

  const ready = entry.status === 'ready';
  return (
    <article className="vault-card">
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
            onClick={() => onTogglePin(entry)}
          >
            <Star size={12} fill={entry.pinned ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            className="vault-icon-btn"
            title="编辑名称 / 标签 / 备注"
            onClick={() => onEdit(entry)}
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            className="vault-icon-btn danger"
            title="彻底删除该 RVC 模型文件"
            onClick={() => onRequestDelete(entry)}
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
          <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => onNavigate('/projects')}>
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
};
