import React from 'react';
import { AlertTriangle, Play, Plus, Sparkles, Square, Trash2 } from 'lucide-react';
import type { ScriptLine, ScriptRole } from '@/types/api';

interface ScriptLinesTableProps {
  lines: ScriptLine[];
  roles: ScriptRole[];
  overrunByLineId: Record<string, number>;
  synthesizingLineId: string | null;
  playingId: string | null;
  disabled: boolean;
  onChangeLines: (lines: ScriptLine[]) => void;
  onSynthesizeLine: (lineId: string) => void;
  onSelectLineVersion: (lineId: string, artifactId: string) => void;
  onTogglePlay: (artifactId: string) => void;
}

export const ScriptLinesTable: React.FC<ScriptLinesTableProps> = ({
  lines,
  roles,
  overrunByLineId,
  synthesizingLineId,
  playingId,
  disabled,
  onChangeLines,
  onSynthesizeLine,
  onSelectLineVersion,
  onTogglePlay,
}) => {
  const addLine = () => {
    const last = lines[lines.length - 1];
    const startMs = last ? last.end_ms + 200 : 0;
    const nextLine: ScriptLine = {
      id: `line_${Date.now().toString(36)}_${lines.length + 1}`,
      start_ms: startMs,
      end_ms: startMs + 3000,
      speaker: roles[0]?.name ?? 'A',
      text: '',
      translation: '',
      versions: [],
      selected_artifact_id: null,
    };
    onChangeLines([...lines, nextLine]);
  };

  const updateLine = (lineId: string, patch: Partial<ScriptLine>) => {
    onChangeLines(lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)));
  };

  const deleteLine = (lineId: string) => {
    onChangeLines(lines.filter((l) => l.id !== lineId));
  };

  return (
    <div className="studio-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div style={{ fontWeight: 600, fontSize: 14 }}>台本与逐句版本 ({lines.length} 句)</div>
        <button type="button" className="btn btn-ghost" disabled={disabled} onClick={addLine}>
          <Plus size={13} /> 新增台词行
        </button>
      </div>

      {lines.length === 0 ? (
        <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: '14px 4px' }}>
          台本为空。你可以点击“新增台词行”，导入 `.srt` / 台本文本，或上传视频并自动转写对白轨。
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {lines.map((line, idx) => {
            const versions = line.versions ?? [];
            const selectedArt = line.selected_artifact_id || versions[versions.length - 1] || '';
            const overrunMs = overrunByLineId[line.id] ?? 0;
            const slotMs = Math.max(0, line.end_ms - line.start_ms);
            const isSynth = synthesizingLineId === line.id;
            const roleMatched = roles.some((r) => r.name === line.speaker);

            return (
              <div
                key={line.id}
                className="studio-well"
                style={{
                  padding: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  borderColor: overrunMs > 0 ? 'rgba(245,166,35,0.55)' : undefined,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="mono chip" style={{ fontSize: 11 }}>#{idx + 1}</span>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5 }}>
                    起(ms)
                    <input
                      type="number"
                      className="field-input mono"
                      style={{ width: 82 }}
                      min={0}
                      step={100}
                      value={line.start_ms}
                      disabled={disabled}
                      onChange={(e) => updateLine(line.id, { start_ms: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5 }}>
                    止(ms)
                    <input
                      type="number"
                      className="field-input mono"
                      style={{ width: 82 }}
                      min={0}
                      step={100}
                      value={line.end_ms}
                      disabled={disabled}
                      onChange={(e) => updateLine(line.id, { end_ms: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  </label>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    槽位 {(slotMs / 1000).toFixed(2)}s
                  </span>

                  {/* Speaker select or free text */}
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <select
                      className="field-select"
                      style={{ width: 120 }}
                      value={roleMatched ? line.speaker : '__custom__'}
                      disabled={disabled}
                      onChange={(e) => {
                        if (e.target.value !== '__custom__') {
                          updateLine(line.id, { speaker: e.target.value });
                        }
                      }}
                    >
                      {roles.map((r) => (
                        <option key={r.name} value={r.name}>
                          {r.name}
                        </option>
                      ))}
                      {!roleMatched && <option value="__custom__">{line.speaker || '未绑定角色'}</option>}
                    </select>
                    <input
                      className="field-input"
                      style={{ width: 88, fontSize: 11.5 }}
                      value={line.speaker}
                      placeholder="说话人"
                      disabled={disabled}
                      onChange={(e) => updateLine(line.id, { speaker: e.target.value })}
                    />
                  </div>

                  {overrunMs > 0 && (
                    <span
                      className="chip"
                      style={{
                        borderColor: 'rgba(245,166,35,0.6)',
                        color: '#fcd34d',
                        background: 'rgba(245,166,35,0.12)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 11,
                      }}
                    >
                      <AlertTriangle size={11} /> 超时 +{Math.round(overrunMs)} ms
                    </span>
                  )}

                  <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
                    {versions.length > 0 && (
                      <select
                        className="field-select mono"
                        style={{ width: 116, fontSize: 11.5 }}
                        value={selectedArt}
                        disabled={disabled}
                        onChange={(e) => onSelectLineVersion(line.id, e.target.value)}
                      >
                        {versions.map((artId, vIdx) => (
                          <option key={artId} value={artId}>
                            版本 v{vIdx + 1}
                          </option>
                        ))}
                      </select>
                    )}

                    {selectedArt && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ height: 28, padding: '0 8px' }}
                        onClick={() => onTogglePlay(selectedArt)}
                      >
                        {playingId === selectedArt ? <Square size={11} /> : <Play size={11} />}
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn btn-accent"
                      style={{ height: 28, padding: '0 10px', fontSize: 11.5 }}
                      disabled={disabled || isSynth || !(line.translation?.trim() || line.text.trim())}
                      onClick={() => onSynthesizeLine(line.id)}
                    >
                      {isSynth ? (
                        <span className="spin-ring" style={{ width: 11, height: 11 }} />
                      ) : (
                        <Sparkles size={12} />
                      )}
                      {versions.length > 0 ? '重配新版本' : '合成此句'}
                    </button>

                    <button
                      type="button"
                      className="btn btn-danger-soft"
                      style={{ height: 28, padding: '0 8px' }}
                      disabled={disabled}
                      title="删除此句"
                      onClick={() => deleteLine(line.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <input
                    className="field-input"
                    value={line.text}
                    placeholder="原文台词"
                    disabled={disabled}
                    onChange={(e) => updateLine(line.id, { text: e.target.value })}
                  />
                  <input
                    className="field-input"
                    value={line.translation ?? ''}
                    placeholder="译文 / 润色台词（非空时优先用于合成与字幕）"
                    disabled={disabled}
                    onChange={(e) => updateLine(line.id, { translation: e.target.value })}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
