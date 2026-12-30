import React, { useRef } from 'react';
import { Download, Pause, Play, Trash2, UploadCloud } from 'lucide-react';
import type { Artifact, ReferenceVaultItem } from '@/types/api';
import type { TtsTakeItem } from '../types';

export interface DubbingInspectorProps {
  promptArtifact: Artifact | null;
  vaultRefs: ReferenceVaultItem[];
  speed: number;
  seed: string;
  fp16: boolean;
  textFrontend: boolean;
  takes: TtsTakeItem[];
  playingId: string | null;
  onUploadReference: (file?: File) => void;
  onClearReference: () => void;
  onReuseVault: (item: ReferenceVaultItem) => void;
  onSpeedChange: (speed: number) => void;
  onSeedChange: (seed: string) => void;
  onFp16Change: (fp16: boolean) => void;
  onTextFrontendChange: (enabled: boolean) => void;
  onTogglePlayTake: (take: TtsTakeItem) => void;
}

export const DubbingInspector: React.FC<DubbingInspectorProps> = ({
  promptArtifact,
  vaultRefs,
  speed,
  seed,
  fp16,
  textFrontend,
  takes,
  playingId,
  onUploadReference,
  onClearReference,
  onReuseVault,
  onSpeedChange,
  onSeedChange,
  onFp16Change,
  onTextFrontendChange,
  onTogglePlayTake,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <aside
      style={{
        borderLeft: '1px solid var(--border-subtle)',
        background: '#111317',
        display: 'flex',
        flexDirection: 'column',
        overflowY: 'auto',
      }}
    >
      <div
        style={{
          padding: 14,
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, color: 'var(--text-muted)' }}>
          <span>目标参考音色</span>
          <button
            type="button"
            className="btn"
            style={{ height: 24, fontSize: 11, padding: '0 8px' }}
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadCloud size={12} /> 上传
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              onUploadReference(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>

        <div
          className="studio-well"
          style={{
            padding: '9px 11px',
            fontSize: 12,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderLeft: promptArtifact ? '2.5px solid #e59a3c' : undefined,
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {promptArtifact ? promptArtifact.filename : '未选择参考干声（≤30秒）'}
          </span>
          {promptArtifact && (
            <button type="button" className="btn" style={{ height: 22, padding: '0 5px' }} onClick={onClearReference}>
              <Trash2 size={12} />
            </button>
          )}
        </div>

        {vaultRefs.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 110, overflowY: 'auto' }}>
            {vaultRefs.slice(0, 6).map((item) => (
              <button
                key={item.artifact_id}
                type="button"
                className="btn"
                style={{
                  justifyContent: 'space-between',
                  height: 26,
                  fontSize: 11.5,
                  border: 'none',
                  background: promptArtifact?.filename === item.filename ? '#1d2028' : 'transparent',
                }}
                onClick={() => onReuseVault(item)}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.pinned ? '★ ' : ''}
                  {item.display_name || item.filename}
                </span>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  {item.duration_ms ? `${(item.duration_ms / 1000).toFixed(1)}s` : ''}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div
        style={{
          padding: 14,
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>合成参数</span>
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 6 }}>
            <span style={{ color: 'var(--text-secondary)' }}>朗读语速</span>
            <span className="mono">{speed.toFixed(2)}×</span>
          </div>
          <input
            type="range"
            min={0.5}
            max={2.0}
            step={0.05}
            value={speed}
            onChange={(e) => onSpeedChange(Number(e.target.value))}
            style={{ width: '100%' }}
          />
        </div>
        <div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>随机种子（选填）</div>
          <input
            type="number"
            min={0}
            value={seed}
            onChange={(e) => onSeedChange(e.target.value)}
            placeholder="留空随机"
            className="mono"
            style={{
              width: '100%',
              height: 28,
              padding: '0 8px',
              borderRadius: 6,
              background: '#16191f',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-subtle)',
              fontSize: 11.5,
            }}
          />
        </div>
        <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)' }}>
          <span>FP16 显卡加速</span>
          <input type="checkbox" checked={fp16} onChange={(e) => onFp16Change(e.target.checked)} />
        </label>
        <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)' }}>
          <span>文本正则前端</span>
          <input type="checkbox" checked={textFrontend} onChange={(e) => onTextFrontendChange(e.target.checked)} />
        </label>
      </div>

      <div style={{ padding: 14, flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>成片记录（{takes.length}）</span>
        {takes.length === 0 ? (
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
            合成完成后会按序号保留每个版本。
          </div>
        ) : (
          takes.map((take, idx) => (
            <div
              key={take.id}
              className="studio-well"
              style={{ padding: '8px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  #{String(takes.length - idx).padStart(2, '0')} · {take.speed.toFixed(2)}× · {take.createdAt}
                </div>
                <div style={{ fontSize: 12, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {take.text}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 24, padding: '0 7px' }}
                  onClick={() => onTogglePlayTake(take)}
                >
                  {playingId === take.id ? <Pause size={12} /> : <Play size={12} />}
                </button>
                <a
                  className="btn"
                  style={{ height: 24, padding: '0 6px', textDecoration: 'none' }}
                  href={take.downloadUrl}
                  download={take.filename}
                >
                  <Download size={12} />
                </a>
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
