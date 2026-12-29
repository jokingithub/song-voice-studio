import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Circle, Download, Play, RefreshCw, Square } from 'lucide-react';
import { studioApi } from '@/api/client';

export interface RealtimeRecordingEntry {
  id: string;
  createdAt: string;
  rawArtifactId: string;
  processedArtifactId: string;
  durationMs: number;
  compensationMs: number;
  recovered?: boolean;
}

interface RealtimeRecorderPanelProps {
  sessionEnabled: boolean;
  recording: boolean;
  compensationMs: number;
  recordings: RealtimeRecordingEntry[];
  onCompensationChange: (ms: number) => void;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onRecoverRecordings?: () => void;
}

type DualPlayMode = 'raw' | 'processed' | 'dual';

export const RealtimeRecorderPanel: React.FC<RealtimeRecorderPanelProps> = ({
  sessionEnabled,
  recording,
  compensationMs,
  recordings,
  onCompensationChange,
  onStartRecording,
  onStopRecording,
  onRecoverRecordings,
}) => {
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [dualFocus, setDualFocus] = useState<'processed' | 'raw'>('processed');
  const rawAudioRef = useRef<HTMLAudioElement | null>(null);
  const procAudioRef = useRef<HTMLAudioElement | null>(null);

  const stopPlayback = useCallback(() => {
    if (rawAudioRef.current) {
      rawAudioRef.current.pause();
      rawAudioRef.current = null;
    }
    if (procAudioRef.current) {
      procAudioRef.current.pause();
      procAudioRef.current = null;
    }
    setPlayingKey(null);
  }, []);

  useEffect(() => stopPlayback, [stopPlayback]);

  // Live A/B mute switching during synchronized dual playback
  useEffect(() => {
    if (!playingKey || !playingKey.endsWith(':dual')) return;
    if (rawAudioRef.current) rawAudioRef.current.muted = dualFocus !== 'raw';
    if (procAudioRef.current) procAudioRef.current.muted = dualFocus !== 'processed';
  }, [dualFocus, playingKey]);

  const togglePlay = async (entry: RealtimeRecordingEntry, mode: DualPlayMode) => {
    const key = `${entry.id}:${mode}`;
    if (playingKey === key) {
      stopPlayback();
      return;
    }
    stopPlayback();

    if (mode === 'raw' || mode === 'processed') {
      const artId = mode === 'raw' ? entry.rawArtifactId : entry.processedArtifactId;
      const audio = new Audio(studioApi.artifactDownloadUrl(artId));
      if (mode === 'raw') rawAudioRef.current = audio;
      else procAudioRef.current = audio;
      audio.onended = () => stopPlayback();
      try {
        await audio.play();
        setPlayingKey(key);
      } catch {
        stopPlayback();
      }
      return;
    }

    // Dual synchronized A/B playback
    const raw = new Audio(studioApi.artifactDownloadUrl(entry.rawArtifactId));
    const proc = new Audio(studioApi.artifactDownloadUrl(entry.processedArtifactId));
    raw.muted = dualFocus !== 'raw';
    proc.muted = dualFocus !== 'processed';
    rawAudioRef.current = raw;
    procAudioRef.current = proc;
    proc.onended = () => stopPlayback();
    raw.onended = () => stopPlayback();
    try {
      await Promise.all([raw.play(), proc.play()]);
      setPlayingKey(key);
    } catch {
      stopPlayback();
    }
  };

  return (
    <div className="studio-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 14 }}>
          <Circle size={13} fill={recording ? '#fb7185' : 'none'} color={recording ? '#fb7185' : 'var(--accent-amber)'} />
          双轨同步录制（原声 + 变声）
        </span>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {onRecoverRecordings && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{ height: 28, fontSize: 11.5 }}
              onClick={onRecoverRecordings}
              title="从项目产物查找已保存的双轨录音 (raw.wav / processed.wav)"
            >
              <RefreshCw size={12} /> 查找已存录音
            </button>
          )}
          {recording ? (
            <button type="button" className="btn btn-danger" onClick={onStopRecording}>
              <Square size={12} /> 停止录制
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!sessionEnabled}
              onClick={onStartRecording}
            >
              <Circle size={11} fill="currentColor" /> 开始双轨录制
            </button>
          )}
        </div>
      </div>

      <div className="studio-well" style={{ padding: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, flex: 1, minWidth: 220 }}>
          <span>延迟对齐补偿</span>
          <input
            type="range"
            min={-2000}
            max={2000}
            step={10}
            value={compensationMs}
            disabled={recording}
            style={{ flex: 1 }}
            onChange={(e) => onCompensationChange(Number(e.target.value))}
          />
        </label>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <input
            type="number"
            className="field-input mono"
            style={{ width: 84 }}
            min={-2000}
            max={2000}
            step={10}
            value={compensationMs}
            disabled={recording}
            onChange={(e) => {
              const v = Math.max(-2000, Math.min(2000, Number(e.target.value) || 0));
              onCompensationChange(v);
            }}
          />
          <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>ms</span>
        </div>
      </div>

      {recordings.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          启动实时变声后可点击“开始双轨录制”；停止录制或结束会话时自动生成对齐的原声与变声双轨文件。
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {recordings.map((rec, idx) => {
            const isDual = playingKey === `${rec.id}:dual`;
            return (
              <div
                key={rec.id}
                className="studio-well"
                style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 12 }}>
                  <span style={{ fontWeight: 600 }}>
                    录制 #{recordings.length - idx} · <span className="mono">{(rec.durationMs / 1000).toFixed(1)}s</span>
                  </span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    补偿 {rec.compensationMs} ms · {rec.createdAt}
                  </span>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className={playingKey === `${rec.id}:raw` ? 'btn btn-accent' : 'btn btn-ghost'}
                    style={{ height: 26, fontSize: 11.5 }}
                    onClick={() => void togglePlay(rec, 'raw')}
                  >
                    {playingKey === `${rec.id}:raw` ? <Square size={11} /> : <Play size={11} />} 原声轨
                  </button>
                  <button
                    type="button"
                    className={playingKey === `${rec.id}:processed` ? 'btn btn-accent' : 'btn btn-ghost'}
                    style={{ height: 26, fontSize: 11.5 }}
                    onClick={() => void togglePlay(rec, 'processed')}
                  >
                    {playingKey === `${rec.id}:processed` ? <Square size={11} /> : <Play size={11} />} 变声轨
                  </button>
                  <button
                    type="button"
                    className={isDual ? 'btn btn-primary' : 'btn btn-ghost'}
                    style={{ height: 26, fontSize: 11.5 }}
                    onClick={() => void togglePlay(rec, 'dual')}
                  >
                    {isDual ? <Square size={11} /> : <Play size={11} />} 双轨同步 A/B
                  </button>
                  {isDual && (
                    <div className="seg" style={{ height: 26 }}>
                      <button
                        type="button"
                        className={`seg-item${dualFocus === 'raw' ? ' active' : ''}`}
                        onClick={() => setDualFocus('raw')}
                      >
                        听原声
                      </button>
                      <button
                        type="button"
                        className={`seg-item${dualFocus === 'processed' ? ' active' : ''}`}
                        onClick={() => setDualFocus('processed')}
                      >
                        听变声
                      </button>
                    </div>
                  )}
                  <a
                    className="btn btn-ghost"
                    style={{ height: 26, fontSize: 11.5, marginLeft: 'auto' }}
                    href={studioApi.artifactDownloadUrl(rec.rawArtifactId)}
                    download="raw.wav"
                  >
                    <Download size={11} /> raw.wav
                  </a>
                  <a
                    className="btn btn-ghost"
                    style={{ height: 26, fontSize: 11.5 }}
                    href={studioApi.artifactDownloadUrl(rec.processedArtifactId)}
                    download="processed.wav"
                  >
                    <Download size={11} /> processed.wav
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
