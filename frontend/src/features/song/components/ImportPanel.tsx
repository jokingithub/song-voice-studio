import React, { useRef } from 'react';
import { ArrowRight, Upload } from 'lucide-react';
import { formatTimeSec } from '@/audio/audioMath';
import type { Artifact } from '@/types/api';

export interface ImportPanelProps {
  sourceArtifact?: Artifact;
  durationSec: number;
  onUploadSource: (file?: File) => void;
  onNextStep: () => void;
}

export const ImportPanel: React.FC<ImportPanelProps> = ({
  sourceArtifact,
  durationSec,
  onUploadSource,
  onNextStep,
}) => {
  const sourceInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>导入原唱音频</h2>
        <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
          支持 WAV、FLAC、MP3、M4A、OGG、Opus；上传后自动创建项目并生成「原唱母带」音轨
        </p>
      </div>

      <div
        className="studio-panel"
        style={{
          position: 'relative',
          overflow: 'hidden',
          padding: '22px 20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          cursor: 'pointer',
        }}
        onClick={() => sourceInputRef.current?.click()}
      >
        <img
          src="/assets/dropzone-vinyl-orb.jpg"
          alt=""
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: 0.35,
            pointerEvents: 'none',
          }}
        />
        <div style={{ position: 'relative', zIndex: 1 }}>
          <div style={{ fontSize: 13.5, fontWeight: 500 }}>
            {sourceArtifact ? '点击替换当前原唱音频' : '点击选择本地原唱歌曲'}
          </div>
          <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
            {sourceArtifact ? `已上传：${sourceArtifact.filename}` : '推荐无损 WAV / FLAC 以获得最佳分离效果'}
          </div>
        </div>
        <button type="button" className="btn" style={{ position: 'relative', zIndex: 1 }}>
          <Upload size={14} /> 选择音频
        </button>
        <input
          ref={sourceInputRef}
          type="file"
          accept=".wav,.mp3,.flac,.m4a,.ogg,.opus,audio/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            onUploadSource(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>

      <div className="kv-grid">
        <div className="kv-box">
          <div className="kv-k">音频时长</div>
          <div className="kv-v mono">{durationSec ? formatTimeSec(durationSec) : '--'}</div>
        </div>
        <div className="kv-box">
          <div className="kv-k">采样率</div>
          <div className="kv-v mono">
            {sourceArtifact?.sample_rate ? `${(sourceArtifact.sample_rate / 1000).toFixed(1)} kHz` : '--'}
          </div>
        </div>
        <div className="kv-box">
          <div className="kv-k">声道</div>
          <div className="kv-v">
            {sourceArtifact?.channels === 2 ? '立体声' : sourceArtifact?.channels === 1 ? '单声道' : '--'}
          </div>
        </div>
        <div className="kv-box">
          <div className="kv-k">文件体积</div>
          <div className="kv-v mono">
            {sourceArtifact?.size_bytes ? `${(sourceArtifact.size_bytes / 1024 / 1024).toFixed(1)} MB` : '--'}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 'auto' }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!sourceArtifact}
          onClick={onNextStep}
        >
          下一步：分离人声 <ArrowRight size={13} />
        </button>
      </div>
    </div>
  );
};
