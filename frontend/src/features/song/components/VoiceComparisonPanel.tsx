import React, { useState } from 'react';
import { BookmarkPlus, Check, Layers, Pause, Play, Plus, Sparkles, Trash2 } from 'lucide-react';
import { formatTimeSec } from '@/audio/audioMath';
import type { ComparisonResult, ConversionSettings, ModelItem } from '@/types/api';
import type { DraftComparisonVariant } from '../hooks/useVoiceComparison';
import { summarizeConversion } from '../utils/conversionParams';

export interface VoiceComparisonPanelProps {
  startMs: number;
  endMs: number;
  hasVocals: boolean;
  busy: boolean;
  models: ModelItem[];
  referenceNames?: Record<string, string>;
  drafts: DraftComparisonVariant[];
  results: ComparisonResult[];
  resultsOutdated: boolean;
  selectedIndex: number | null;
  snipPlaying: string;
  onAddCurrent: (customName?: string) => void;
  onRenameDraft: (id: string, name: string) => void;
  onRemoveDraft: (id: string) => void;
  onClearDrafts: () => void;
  onRunComparison: () => void;
  onPlayArtifact: (artifactId: string) => void;
  onSelectResult: (index: number) => void;
  onConvertWithResult: (conversion: ConversionSettings) => void;
  onSaveResultAsVersion: (name: string, conversion: ConversionSettings) => void;
}

export const VoiceComparisonPanel: React.FC<VoiceComparisonPanelProps> = ({
  startMs,
  endMs,
  hasVocals,
  busy,
  models,
  referenceNames = {},
  drafts,
  results,
  resultsOutdated,
  selectedIndex,
  snipPlaying,
  onAddCurrent,
  onRenameDraft,
  onRemoveDraft,
  onClearDrafts,
  onRunComparison,
  onPlayArtifact,
  onSelectResult,
  onConvertWithResult,
  onSaveResultAsVersion,
}) => {
  const [draftName, setDraftName] = useState('');
  const [expanded, setExpanded] = useState(false);

  const openPanel = expanded || drafts.length > 0 || results.length > 0;
  const canRun = hasVocals && drafts.length >= 2 && drafts.length <= 8 && !busy;

  return (
    <div
      className="studio-panel"
      style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Layers size={14} color="var(--accent-cyan)" />
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>多音色 / 参数对比试听</span>
          <span className="chip mono">
            {formatTimeSec(startMs / 1000)} – {formatTimeSec(endMs / 1000)} · {drafts.length}/8 版
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {!openPanel ? (
            <button
              type="button"
              className="btn"
              style={{ height: 24, fontSize: 11.5 }}
              onClick={() => setExpanded(true)}
            >
              <Plus size={12} /> 展开对比队列
            </button>
          ) : (
            <>
              {drafts.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ height: 24, fontSize: 11 }}
                  disabled={busy}
                  onClick={onClearDrafts}
                >
                  清空
                </button>
              )}
              <button
                type="button"
                className="btn btn-accent"
                style={{ height: 25, fontSize: 11.5 }}
                disabled={!canRun}
                onClick={onRunComparison}
              >
                <Sparkles size={12} /> 生成对比试听（{drafts.length} 版）
              </button>
            </>
          )}
        </div>
      </div>

      {openPanel && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <input
              className="field-input"
              style={{ flex: 1, minWidth: 160, height: 27, fontSize: 12 }}
              maxLength={80}
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              placeholder="版本名称（留空自动按引擎/音色/移调命名）"
            />
            <button
              type="button"
              className="btn"
              style={{ height: 27, fontSize: 12 }}
              disabled={busy || drafts.length >= 8}
              onClick={() => {
                onAddCurrent(draftName);
                setDraftName('');
              }}
            >
              <Plus size={12} /> 加入当前音色与参数
            </button>
          </div>

          {drafts.length === 0 ? (
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              切换上方引擎、音色或半音参数后，依次点击「加入当前音色与参数」（添加 2–8 个版本），系统将在同一选段统一响度生成试听对比。
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {drafts.map((item, idx) => (
                <div
                  key={item.id}
                  className="studio-well"
                  style={{
                    padding: '6px 9px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', width: 20 }}>
                    #{idx + 1}
                  </span>
                  <input
                    className="field-input"
                    style={{ height: 24, fontSize: 12, width: 170 }}
                    maxLength={80}
                    value={item.name}
                    onChange={(e) => onRenameDraft(item.id, e.target.value)}
                  />
                  <span
                    className="mono"
                    style={{
                      flex: 1,
                      fontSize: 11,
                      color: 'var(--text-secondary)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {summarizeConversion(item.conversion, models, referenceNames)}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ height: 24, padding: '0 6px' }}
                    disabled={busy}
                    onClick={() => onRemoveDraft(item.id)}
                    title="移除该版本"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
              {drafts.length === 1 && (
                <div style={{ fontSize: 11, color: 'var(--accent-amber)' }}>
                  再添加至少 1 个版本即可开始对比（支持 2–8 版）。
                </div>
              )}
            </div>
          )}

          {results.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4, borderTop: '1px solid var(--border-subtle)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
                <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                  对比试听结果（等响度对齐 · 共 {results.length} 版）
                </span>
                {resultsOutdated && (
                  <span style={{ color: 'var(--accent-amber)' }}>选段或伴奏已变更，可重新生成对比</span>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8 }}>
                {results.map((res, idx) => {
                  const isSelected = selectedIndex === idx;
                  const playingDry = snipPlaying === res.preview_artifact_id;
                  const playingMix = Boolean(res.preview_mix_artifact_id && snipPlaying === res.preview_mix_artifact_id);
                  return (
                    <div
                      key={`${res.preview_artifact_id}_${idx}`}
                      className="studio-well"
                      style={{
                        padding: '9px 10px',
                        borderColor: isSelected ? 'var(--accent-amber)' : 'var(--border-subtle)',
                        background: isSelected ? 'rgba(217,155,67,0.08)' : undefined,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 7,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {idx + 1}. {res.name}
                        </span>
                        {isSelected && (
                          <span className="chip" style={{ color: 'var(--accent-amber)', fontSize: 10.5 }}>
                            已选定
                          </span>
                        )}
                      </div>

                      <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                        {summarizeConversion(res.conversion, models, referenceNames)}
                      </div>

                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn"
                          style={{ height: 24, fontSize: 11.5 }}
                          onClick={() => onPlayArtifact(res.preview_artifact_id)}
                        >
                          {playingDry ? <Pause size={11} /> : <Play size={11} />}
                          {playingDry ? '暂停' : '干声'}
                        </button>
                        {res.preview_mix_artifact_id && (
                          <button
                            type="button"
                            className="btn"
                            style={{ height: 24, fontSize: 11.5 }}
                            onClick={() => onPlayArtifact(res.preview_mix_artifact_id!)}
                          >
                            {playingMix ? <Pause size={11} /> : <Play size={11} />}
                            {playingMix ? '暂停' : '带伴奏'}
                          </button>
                        )}
                        <button
                          type="button"
                          className={isSelected ? 'btn btn-accent' : 'btn'}
                          style={{ height: 24, fontSize: 11.5, marginLeft: 'auto' }}
                          onClick={() => onSelectResult(idx)}
                        >
                          <Check size={11} /> {isSelected ? '已载入参数' : '选用此版'}
                        </button>
                      </div>

                      {isSelected && (
                        <div style={{ display: 'flex', gap: 6, paddingTop: 4, borderTop: '1px solid var(--border-subtle)' }}>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ height: 25, fontSize: 11.5, flex: 1 }}
                            disabled={busy}
                            onClick={() => onConvertWithResult(res.conversion)}
                          >
                            用此版转换整首
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ height: 25, fontSize: 11.5 }}
                            disabled={busy}
                            onClick={() => onSaveResultAsVersion(res.name, res.conversion)}
                            title="将选定参数保存为项目版本，重开可恢复"
                          >
                            <BookmarkPlus size={12} /> 存版本
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
