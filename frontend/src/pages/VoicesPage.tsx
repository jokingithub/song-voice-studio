import React, { useEffect, useRef, useState } from 'react';
import { Play, Plus, RefreshCw, Square, Trash2 } from 'lucide-react';
import { useModelStore } from '@/stores/modelStore';
import { studioApi } from '@/api/client';
import type { ReferenceVaultItem, VoiceEngine } from '@/types/api';

export const VoicesPage: React.FC = () => {
  const { voices, deleteVoice } = useModelStore();
  const [tab, setTab] = useState<'all' | 'vault' | VoiceEngine>('all');
  const [vaultItems, setVaultItems] = useState<ReferenceVaultItem[]>([]);
  const [loadingVault, setLoadingVault] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const loadVault = async () => {
    setLoadingVault(true);
    try {
      const items = await studioApi.listReferenceVault();
      setVaultItems(items);
    } catch {
      setVaultItems([]);
    } finally {
      setLoadingVault(false);
    }
  };

  useEffect(() => {
    void loadVault();
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const toggleAudition = (id: string, url: string) => {
    if (playingId === id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.onended = () => setPlayingId(null);
    }
    audioRef.current.src = url;
    void audioRef.current.play().then(() => setPlayingId(id)).catch(() => setPlayingId(null));
  };

  const handleImportReference = async (file?: File) => {
    if (!file) return;
    try {
      const project = await studioApi.createProject('音色库 · ' + file.name.replace(/\.[^.]+$/, ''));
      await studioApi.uploadReference(project.id, file);
      await loadVault();
    } catch {
      // handled gracefully by keeping existing list
    }
  };

  const items = tab === 'all' ? voices : tab === 'vault' ? [] : voices.filter((v) => v.engine === tab);
  const showVault = tab === 'all' || tab === 'vault' || tab === 'seedvc';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 1280, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>音色库</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
            自动汇总本机历史项目上传过的 Seed-VC 参考干声，并支持管理 RVC 模型音色
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn" onClick={() => void loadVault()} disabled={loadingVault}>
            <RefreshCw size={14} /> {loadingVault ? '扫描中…' : '重新扫描音色库'}
          </button>
          <button className="btn btn-primary" onClick={() => uploadInputRef.current?.click()}>
            <Plus size={15} /> 导入参考音色
          </button>
          <input
            ref={uploadInputRef}
            type="file"
            accept="audio/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              void handleImportReference(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      <div className="studio-well" style={{ display: 'inline-flex', padding: 4, gap: 4, alignSelf: 'flex-start' }}>
        {(
          [
            ['all', '全部音色'],
            ['vault', `已上传参考音色 (${vaultItems.length})`],
            ['seedvc', 'Seed-VC 参考音频'],
            ['rvc', 'RVC 模型音色'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            className="btn"
            onClick={() => setTab(id)}
            style={{
              height: 32,
              border: 'none',
              background: tab === id ? 'rgba(229,154,60,0.16)' : 'transparent',
              color: tab === id ? 'var(--accent-amber-bright)' : 'var(--text-secondary)',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {showVault && vaultItems.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
            真实历史参考音色（来自本地项目库）
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 14 }}>
            {vaultItems.map((ref) => {
              const isPlaying = playingId === ref.artifact_id;
              return (
                <article
                  key={ref.artifact_id}
                  className="studio-panel"
                  style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {ref.filename}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                        来源工程：{ref.project_name}
                      </div>
                    </div>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--accent-cyan)', flexShrink: 0 }}>
                      {ref.sample_rate ? `${(ref.sample_rate / 1000).toFixed(1)}kHz` : 'Seed-VC'}
                    </span>
                  </div>

                  <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    时长 {ref.duration_ms ? `${(ref.duration_ms / 1000).toFixed(1)} 秒` : '--'} ·{' '}
                    {ref.size_bytes ? `${(ref.size_bytes / 1024 / 1024).toFixed(2)} MB` : '--'}
                  </div>

                  <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
                    <button
                      className="btn"
                      style={{ flex: 1 }}
                      onClick={() => toggleAudition(ref.artifact_id, ref.download_url)}
                    >
                      {isPlaying ? <Square size={13} /> : <Play size={13} />}
                      {isPlaying ? '停止试听' : '试听干声'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {items.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 16 }}>
          {items.map((voice) => (
            <article
              key={voice.id}
              className="studio-panel"
              style={{ overflow: 'hidden', display: 'flex', flexDirection: 'column' }}
            >
              <div style={{ position: 'relative', height: 180, overflow: 'hidden' }}>
                <img
                  src={voice.cover_image}
                  alt={voice.name}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
                <span
                  className="mono"
                  style={{
                    position: 'absolute',
                    top: 12,
                    left: 12,
                    padding: '3px 9px',
                    borderRadius: 999,
                    fontSize: 11,
                    background: 'rgba(9,11,16,0.78)',
                    backdropFilter: 'blur(8px)',
                    border: '1px solid rgba(255,255,255,0.14)',
                  }}
                >
                  {voice.engine.toUpperCase()} · {((voice.sample_rate ?? 44100) / 1000).toFixed(1)}kHz
                </span>
              </div>

              <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }}>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 600 }}>{voice.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                    {voice.subtitle}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {voice.tags.map((tag) => (
                    <span
                      key={tag}
                      style={{
                        fontSize: 11,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: 'rgba(255,255,255,0.06)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {tag}
                    </span>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: 8, marginTop: 'auto', paddingTop: 6 }}>
                  <button
                    className="btn btn-cyan"
                    style={{ flex: 1 }}
                    disabled={!voice.artifact_id}
                    onClick={() =>
                      voice.artifact_id &&
                      toggleAudition(voice.id, studioApi.artifactDownloadUrl(voice.artifact_id))
                    }
                  >
                    {playingId === voice.id ? <Square size={14} /> : <Play size={14} />}
                    {voice.artifact_id ? (playingId === voice.id ? '停止试听' : '试听样音') : '待导入音频'}
                  </button>
                  <button className="btn" onClick={() => deleteVoice(voice.id)} title="删除音色">
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
