import React from 'react';
import type { VoiceCategory, VoiceSortBy } from '../types';

export interface VoiceFilterBarProps {
  category: VoiceCategory;
  totalCount: number;
  refCount: number;
  rvcCount: number;
  query: string;
  onlyPinned: boolean;
  onlyShort: boolean;
  sortBy: VoiceSortBy;
  onCategoryChange: (cat: VoiceCategory) => void;
  onQueryChange: (q: string) => void;
  onTogglePinned: () => void;
  onToggleShort: () => void;
  onSortByChange: (sort: VoiceSortBy) => void;
}

export const VoiceFilterBar: React.FC<VoiceFilterBarProps> = ({
  category,
  totalCount,
  refCount,
  rvcCount,
  query,
  onlyPinned,
  onlyShort,
  sortBy,
  onCategoryChange,
  onQueryChange,
  onTogglePinned,
  onToggleShort,
  onSortByChange,
}) => {
  return (
    <div className="filter-bar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 260, flexWrap: 'wrap' }}>
        <div className="seg" role="tablist" aria-label="音色分类">
          <button
            type="button"
            className={`seg-item ${category === 'all' ? 'active' : ''}`}
            onClick={() => onCategoryChange('all')}
          >
            全部 ({totalCount})
          </button>
          <button
            type="button"
            className={`seg-item ${category === 'reference' ? 'active' : ''}`}
            onClick={() => onCategoryChange('reference')}
          >
            参考干声 · 通用 ({refCount})
          </button>
          <button
            type="button"
            className={`seg-item ${category === 'rvc' ? 'active' : ''}`}
            onClick={() => onCategoryChange('rvc')}
          >
            RVC 模型音色 ({rvcCount})
          </button>
        </div>

        <input
          className="field-input"
          style={{ maxWidth: 230, height: 28 }}
          placeholder="搜索名称、标签、文件名..."
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
        />

        <button
          type="button"
          className="chip"
          style={{
            height: 26,
            cursor: 'pointer',
            borderColor: onlyPinned ? 'var(--accent-amber)' : undefined,
            color: onlyPinned ? 'var(--accent-amber)' : undefined,
          }}
          onClick={onTogglePinned}
        >
          ★ 收藏置顶
        </button>

        {category !== 'rvc' && (
          <button
            type="button"
            className="chip"
            style={{
              height: 26,
              cursor: 'pointer',
              borderColor: onlyShort ? 'var(--accent-cyan)' : undefined,
              color: onlyShort ? 'var(--accent-cyan)' : undefined,
            }}
            onClick={onToggleShort}
          >
            适合配音 ≤30s
          </button>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>排序</span>
        <select
          className="field-select"
          style={{ width: 132, height: 28, fontSize: 11.5 }}
          value={sortBy}
          onChange={(e) => onSortByChange(e.target.value as VoiceSortBy)}
        >
          <option value="default">收藏优先 · 分类</option>
          <option value="duration">时长由短到长</option>
          <option value="name">名称 A–Z</option>
        </select>
      </div>
    </div>
  );
};
