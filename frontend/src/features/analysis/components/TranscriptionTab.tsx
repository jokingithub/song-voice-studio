import React, { useState } from 'react';
import { ArrowRight, Download, FileText, MessageSquareText } from 'lucide-react';
import type { ScriptLine, TranscriptionResult } from '@/types/api';

export interface TranscriptionTabProps {
  projectId: string;
  artifactId: string;
  busy: boolean;
  result: TranscriptionResult | null;
  segments: ScriptLine[];
  exportingSrt: boolean;
  onRunTranscription: (language: string, speakers: number) => void;
  onUpdateSegment: (id: string, patch: Partial<ScriptLine>) => void;
  onExportSrt: () => void;
  onSendToDubbingPrompt: () => void;
  onSendToScriptEditor: () => void;
}

export const TranscriptionTab: React.FC<TranscriptionTabProps> = ({
  projectId,
  artifactId,
  busy,
  result,
  segments,
  exportingSrt,
  onRunTranscription,
  onUpdateSegment,
  onExportSrt,
  onSendToDubbingPrompt,
  onSendToScriptEditor,
}) => {
  const [language, setLanguage] = useState('auto');
  const [speakers, setSpeakers] = useState(1);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>本地语音转写、校对与 SRT 字幕导出</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
              生成带时间戳和说话人的分段文本，校对后可导出 SRT、写入多角色台本或回填 CosyVoice3 参考原文
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!projectId || !artifactId || busy}
            onClick={() => onRunTranscription(language, speakers)}
          >
            <FileText size={13} /> 开始语音转写
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div className="studio-well" style={{ padding: '8px 10px' }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>识别语言</div>
            <select
              className="field-select"
              style={{ height: 26, fontSize: 12 }}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="auto">自动检测</option>
              <option value="zh">中文 (zh)</option>
              <option value="en">英文 (en)</option>
              <option value="ja">日文 (ja)</option>
            </select>
          </div>
          <div className="studio-well" style={{ padding: '8px 10px' }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>预计说话人数</div>
            <input
              type="number"
              min={1}
              max={8}
              className="field-input mono"
              style={{ height: 26, fontSize: 12 }}
              value={speakers}
              onChange={(e) => setSpeakers(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
            />
          </div>
        </div>
      </div>

      {result && (
        <div className="studio-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>转写结果校对</span>
              <span className="chip mono">语言：{result.language} · {segments.length} 句</span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn"
                disabled={exportingSrt || segments.length === 0}
                onClick={onExportSrt}
              >
                <Download size={12} /> {exportingSrt ? '导出中…' : '导出 SRT'}
              </button>
              <button
                type="button"
                className="btn"
                disabled={segments.length === 0}
                onClick={onSendToDubbingPrompt}
              >
                <MessageSquareText size={12} /> 回填配音参考原文
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={segments.length === 0}
                onClick={onSendToScriptEditor}
              >
                写入多角色台本 <ArrowRight size={12} />
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 340, overflowY: 'auto' }}>
            {segments.map((seg, idx) => (
              <div
                key={seg.id}
                className="studio-well"
                style={{
                  padding: '7px 10px',
                  display: 'grid',
                  gridTemplateColumns: '46px 128px 106px minmax(0, 1fr)',
                  gap: 8,
                  alignItems: 'center',
                }}
              >
                <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  #{idx + 1}
                </span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                  {(seg.start_ms / 1000).toFixed(2)}s – {(seg.end_ms / 1000).toFixed(2)}s
                </span>
                <input
                  className="field-input"
                  style={{ height: 25, fontSize: 11.5 }}
                  value={seg.speaker}
                  onChange={(e) => onUpdateSegment(seg.id, { speaker: e.target.value })}
                />
                <input
                  className="field-input"
                  style={{ height: 25, fontSize: 12 }}
                  value={seg.text}
                  onChange={(e) => onUpdateSegment(seg.id, { text: e.target.value })}
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
