import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { useModelStore } from '@/stores/modelStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { BaseModelImportModal } from '../components/BaseModelImportModal';
import { ModelCatalogRow } from '../components/ModelCatalogRow';
import { RvcRuntimeRow } from '../components/RvcRuntimeRow';
import { MODEL_CATEGORIES, type ModelCategoryKey } from '../constants';

export const ModelsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    models,
    cancellingIds,
    downloadMessages,
    rvcRuntime,
    rvcRuntimeCancelling,
    refreshModels,
    startRvcRuntimeInstall,
    cancelRvcRuntimeInstall,
    startDownload,
    cancelDownload,
  } = useModelStore();
  const { probeBackend } = useSettingsStore();

  const initialCat = searchParams.get('category');
  const validInitialCat: ModelCategoryKey =
    initialCat === 'uvr5' || initialCat === 'seedvc' || initialCat === 'rvc' || initialCat === 'cosyvoice'
      ? initialCat
      : 'all';

  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'downloadable'>('all');
  const [categoryFilter, setCategoryFilter] = useState<ModelCategoryKey>(validInitialCat);
  const [refreshing, setRefreshing] = useState(false);
  const [importTarget, setImportTarget] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);

  useEffect(() => {
    const param = searchParams.get('category');
    if (param === 'uvr5' || param === 'seedvc' || param === 'rvc' || param === 'cosyvoice') {
      setCategoryFilter(param);
    }
  }, [searchParams]);

  const handleSelectCategory = (cat: ModelCategoryKey) => {
    setCategoryFilter(cat);
    if (cat === 'all') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ category: cat }, { replace: true });
    }
  };

  const baseModels = useMemo(
    () => models.filter((m) => !(m.engine === 'rvc' && m.id !== 'rvc-base-assets')),
    [models],
  );
  const userRvcVoiceCount = useMemo(
    () => models.filter((m) => m.engine === 'rvc' && m.id !== 'rvc-base-assets').length,
    [models],
  );

  const readyCount = baseModels.filter((m) => m.status === 'ready').length;
  const dlCount = baseModels.filter((m) => m.status !== 'ready' && m.downloadable).length;

  const filteredModels = useMemo(() => {
    return baseModels.filter((m) => {
      if (categoryFilter !== 'all' && m.engine !== categoryFilter) return false;
      if (statusFilter === 'ready') return m.status === 'ready';
      if (statusFilter === 'downloadable') return m.status !== 'ready' && m.downloadable;
      return true;
    });
  }, [baseModels, categoryFilter, statusFilter]);

  const rvcRuntimeReady = Boolean(rvcRuntime?.installed || rvcRuntime?.status === 'ready');
  const showRvcRuntimeRow =
    (categoryFilter === 'all' || categoryFilter === 'rvc') &&
    (statusFilter === 'all' ||
      (statusFilter === 'ready' && rvcRuntimeReady) ||
      (statusFilter === 'downloadable' && !rvcRuntimeReady));

  const groupedSections = useMemo(() => {
    return MODEL_CATEGORIES.map((cat) => {
      const catAll = baseModels.filter((m) => m.engine === cat.key);
      const catVisible = filteredModels.filter((m) => m.engine === cat.key);
      const isRvcCat = cat.key === 'rvc';
      const extraTotal = isRvcCat ? 1 : 0;
      const extraReady = isRvcCat && rvcRuntimeReady ? 1 : 0;
      const catReady = catAll.filter((m) => m.status === 'ready').length + extraReady;
      return {
        meta: cat,
        items: catVisible,
        includeRuntimeRow: isRvcCat && showRvcRuntimeRow,
        totalCount: catAll.length + extraTotal,
        readyCount: catReady,
      };
    }).filter((section) => section.items.length > 0 || section.includeRuntimeRow);
  }, [baseModels, filteredModels, rvcRuntimeReady, showRvcRuntimeRow]);

  const handleReload = async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshModels(), probeBackend()]);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, overflow: 'hidden' }}>
          <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }}>模型管理</span>
          <span className="slash-sep">/</span>
          <span
            className="mono"
            style={{
              fontSize: 11,
              color: 'var(--text-muted)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            按功能分类管理基础推理引擎 · 已安装 {readyCount} / 共 {baseModels.length} 个模型
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <div className="seg">
            <button
              type="button"
              className={`seg-item ${statusFilter === 'all' ? 'active' : ''}`}
              onClick={() => setStatusFilter('all')}
            >
              全部 ({baseModels.length})
            </button>
            <button
              type="button"
              className={`seg-item ${statusFilter === 'ready' ? 'active' : ''}`}
              onClick={() => setStatusFilter('ready')}
            >
              已安装 ({readyCount})
            </button>
            <button
              type="button"
              className={`seg-item ${statusFilter === 'downloadable' ? 'active' : ''}`}
              onClick={() => setStatusFilter('downloadable')}
            >
              待下载 ({dlCount})
            </button>
          </div>
          <button
            type="button"
            className="btn"
            style={{ height: 28 }}
            disabled={refreshing}
            onClick={() => void handleReload()}
          >
            <RefreshCw size={13} /> 重新扫描
          </button>
        </div>
      </div>

      <div className="scroll-page">
        <div style={{ maxWidth: 1180, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {userRvcVoiceCount > 0 && (
            <div
              className="studio-panel"
              style={{
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                个人导入的 <strong style={{ color: 'var(--text-primary)' }}>{userRvcVoiceCount} 个 RVC 音色模型</strong>{' '}
                已归类到「音色库」，本页仅管理底层推理引擎与基础权重。
              </span>
              <button
                type="button"
                className="btn"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() => navigate('/voices')}
              >
                前往音色库管理 <ArrowRight size={12} />
              </button>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div className="seg" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`seg-item ${categoryFilter === 'all' ? 'active' : ''}`}
                onClick={() => handleSelectCategory('all')}
              >
                全部类别 ({baseModels.length + 1})
              </button>
              {MODEL_CATEGORIES.map((cat) => {
                const count = baseModels.filter((m) => m.engine === cat.key).length + (cat.key === 'rvc' ? 1 : 0);
                if (count === 0) return null;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    className={`seg-item ${categoryFilter === cat.key ? 'active' : ''}`}
                    onClick={() => handleSelectCategory(cat.key)}
                  >
                    <span
                      style={{
                        display: 'inline-block',
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: cat.accent,
                        marginRight: 6,
                        verticalAlign: 'middle',
                      }}
                    />
                    {cat.shortLabel} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          {groupedSections.length === 0 ? (
            <div className="studio-panel" style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)' }}>
              {models.length === 0 ? '未检测到后端模型列表，请确认本地后端已启动。' : '当前筛选条件下没有基础模型。'}
            </div>
          ) : (
            groupedSections.map((section) => (
              <section key={section.meta.key} className="model-category-group">
                <div className="model-category-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        width: 3,
                        height: 14,
                        borderRadius: 2,
                        background: section.meta.accent,
                        flexShrink: 0,
                      }}
                    />
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                      {section.meta.title}
                    </span>
                    <span className="chip mono" style={{ color: section.meta.accent, fontSize: 10 }}>
                      {section.meta.engineTag}
                    </span>
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{section.meta.summary}</span>
                  </div>
                  <span
                    className="mono"
                    style={{
                      fontSize: 11,
                      color:
                        section.readyCount === section.totalCount ? 'var(--accent-emerald)' : 'var(--accent-amber)',
                      flexShrink: 0,
                    }}
                  >
                    已就绪 {section.readyCount} / {section.totalCount}
                  </span>
                </div>
                <div className="data-list">
                  {section.includeRuntimeRow && (
                    <RvcRuntimeRow
                      rvcRuntime={rvcRuntime}
                      cancelling={rvcRuntimeCancelling}
                      onStartInstall={() => void startRvcRuntimeInstall()}
                      onCancelInstall={() => void cancelRvcRuntimeInstall()}
                    />
                  )}
                  {section.items.map((m) => (
                    <ModelCatalogRow
                      key={m.id}
                      model={m}
                      cancelling={Boolean(cancellingIds[m.id])}
                      downloadMessage={downloadMessages[m.id]}
                      onStartDownload={(id) => void startDownload(id)}
                      onCancelDownload={(id, jobId) => void cancelDownload(id, jobId)}
                      onOpenManualImport={setImportTarget}
                    />
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>

      <BaseModelImportModal
        modelId={importTarget?.id ?? null}
        modelName={importTarget?.name}
        onClose={() => setImportTarget(null)}
        onUpdated={handleReload}
      />
    </div>
  );
};
