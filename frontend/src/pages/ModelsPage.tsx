import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Cpu, Download, RefreshCw, Square, Upload } from 'lucide-react';
import { useModelStore } from '@/stores/modelStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { BaseModelImportModal } from '@/components/BaseModelImportModal';
import type { EngineKind, ModelItem } from '@/types/api';

type CategoryKey = 'all' | EngineKind;

interface CategoryMeta {
  key: EngineKind;
  title: string;
  shortLabel: string;
  engineTag: string;
  accent: string;
  summary: string;
}

const MODEL_CATEGORIES: CategoryMeta[] = [
  {
    key: 'uvr5',
    title: '人声与伴奏分离',
    shortLabel: '人声分离',
    engineTag: 'UVR5',
    accent: 'var(--accent-amber)',
    summary: '用于「歌曲工作台」第 2 步，将完整歌曲拆分为干净的人声干声与纯伴奏',
  },
  {
    key: 'seedvc',
    title: '零样本音色转换与实时变声',
    shortLabel: 'Seed-VC 变声',
    engineTag: 'SEED-VC',
    accent: 'var(--accent-cyan)',
    summary: '只需一段参考干声即可克隆音色，覆盖歌曲变声与低延迟麦克风实时变声',
  },
  {
    key: 'rvc',
    title: 'RVC 专属模型推理底座',
    shortLabel: 'RVC 底座',
    engineTag: 'RVC',
    accent: 'var(--accent-emerald)',
    summary: '驱动「音色库」中导入的个人 .pth 音色模型所需的运行环境与公共基础权重，所有 RVC 音色共用',
  },
  {
    key: 'cosyvoice',
    title: '文本配音与语音合成',
    shortLabel: '文本配音',
    engineTag: 'COSYVOICE3',
    accent: 'var(--accent-violet)',
    summary: '用于「文本配音」模块，输入台词结合参考声音生成自然中文或跨语种配音',
  },
];

interface ModelRoleCopy {
  summary: string;
  badge?: string;
  badgeColor?: string;
}

const MODEL_ROLE_COPY: Record<string, ModelRoleCopy> = {
  'bs-roformer': {
    summary: '旗舰级人声分离模型，干声最纯净、伴奏残留最少，适合作为日常主力分离引擎。',
    badge: '主力推荐',
    badgeColor: 'var(--accent-amber)',
  },
  'uvr-mdx-net-inst-hq-5': {
    summary: '轻量快速伴奏分离模型，显存占用低、处理速度快，适合老显卡或快速出伴奏。',
    badge: '轻量快速',
  },
  'seedvc-realtime': {
    summary: '专为「实时变声」优化的超低延迟流式模型，预热后单块推理稳定在约 80 ms。',
    badge: '专用实时',
    badgeColor: 'var(--accent-emerald)',
  },
  'seedvc-small-wavenet': {
    summary: '轻量均衡型零样本变声模型，生成速度较快，也可作为实时变声的备用回退模型。',
    badge: '均衡快速',
  },
  'seedvc-base-f0': {
    summary: '旗舰级歌曲变声模型（44.1 kHz + F0 音高锁定），唱歌音准与音质表现最佳。',
    badge: '歌曲推荐',
    badgeColor: 'var(--accent-cyan)',
  },
  'rvc-base-assets': {
    summary: 'RVC 变声必备公共权重（HuBERT 提取人声特征 + RMVPE 提取歌唱音高），安装一次全局生效。',
    badge: 'RVC 必装',
    badgeColor: 'var(--accent-emerald)',
  },
  'cosyvoice3-fun-0.5b': {
    summary: '本地零样本语音合成大模型，支持原声复刻、跨语种克隆以及情感/方言指令式配音。',
    badge: '配音引擎',
    badgeColor: 'var(--accent-violet)',
  },
};

function formatBytesHuman(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '--';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
}

function formatDownloadSource(src?: string | null): string {
  if (!src) return '需手动导入';
  const lower = src.toLowerCase();
  if (lower === 'modelscope') return 'ModelScope 魔搭';
  if (lower === 'huggingface') return 'Hugging Face';
  return src;
}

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
  const validInitialCat: CategoryKey =
    initialCat === 'uvr5' || initialCat === 'seedvc' || initialCat === 'rvc' || initialCat === 'cosyvoice'
      ? initialCat
      : 'all';

  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'downloadable'>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryKey>(validInitialCat);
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

  const handleSelectCategory = (cat: CategoryKey) => {
    setCategoryFilter(cat);
    if (cat === 'all') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ category: cat }, { replace: true });
    }
  };

  // Separate system/base engine models from user-imported RVC voice models (which belong in 音色库)
  const baseModels = useMemo(
    () => models.filter((m) => !(m.engine === 'rvc' && m.id !== 'rvc-base-assets')),
    [models]
  );
  const userRvcVoiceCount = useMemo(
    () => models.filter((m) => m.engine === 'rvc' && m.id !== 'rvc-base-assets').length,
    [models]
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

  const renderRvcRuntimeRow = () => {
    const status = rvcRuntime?.status ?? 'not_installed';
    const isReady = Boolean(rvcRuntime?.installed || status === 'ready');
    const isInstalling = status === 'installing';
    const isError = status === 'error';
    const pct = Math.max(0, Math.min(100, Math.round(rvcRuntime?.progress ?? 0)));
    const logs = rvcRuntime?.logs ?? [];
    const recentLogs = logs.slice(-4);
    const envPath = isReady
      ? rvcRuntime?.python_executable || '.venv-rvc'
      : rvcRuntime?.target_venv_dir || '.venv-rvc';

    return (
      <div key="rvc-python-runtime" className="model-row">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>RVC 独立推理环境（rvc-python）</span>
            <span
              className="chip"
              style={{
                color: 'var(--accent-emerald)',
                fontSize: 10.5,
                padding: '1px 6px',
              }}
            >
              运行环境
            </span>
            <span
              className={`model-status-pill ${
                isReady ? 'ready' : isInstalling ? 'downloading' : isError ? 'error' : 'available'
              }`}
            >
              {isReady ? (
                <>
                  <span className="status-dot green" /> 已安装
                </>
              ) : isInstalling ? (
                <>
                  <span className="spin-ring" style={{ width: 10, height: 10, color: 'var(--accent-amber)' }} /> 安装中
                </>
              ) : isError ? (
                <>
                  <span className="status-dot red" /> 安装失败
                </>
              ) : (
                '未安装'
              )}
            </span>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              rvc-python==0.1.5
            </span>
          </div>

          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 5, lineHeight: 1.45 }}>
            自动创建独立虚拟环境（.venv-rvc）并安装适配 NVIDIA CUDA 的 PyTorch 与 rvc-python，与主环境完全隔离不冲突。
          </div>

          <div
            className="mono"
            style={{
              fontSize: 10.5,
              color: 'var(--text-muted)',
              marginTop: 5,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={envPath}
          >
            {isReady ? '当前解释器：' : '安装目录：'}
            {envPath}
          </div>

          {isInstalling && (
            <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 11, color: 'var(--text-secondary)' }}>
                <span>{rvcRuntime?.message || '正在创建并安装 RVC 独立环境…'}</span>
                <span className="mono" style={{ color: 'var(--accent-amber)', flexShrink: 0 }}>{pct}%</span>
              </div>
              <div className="hair-bar" style={{ height: 5 }}>
                <div
                  className="hair-bar-fill"
                  style={{ width: `${pct}%`, background: 'var(--accent-amber)' }}
                />
              </div>
              {recentLogs.length > 0 && (
                <div
                  className="mono"
                  style={{
                    marginTop: 2,
                    padding: '6px 8px',
                    borderRadius: 6,
                    background: 'rgba(10, 10, 14, 0.72)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 10.5,
                    color: 'var(--text-muted)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    maxHeight: 74,
                    overflow: 'hidden',
                  }}
                >
                  {recentLogs.map((line, i) => (
                    <div key={i} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {line}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {isError && rvcRuntime?.error && (
            <div style={{ marginTop: 6, fontSize: 11.5, color: '#f0959c', wordBreak: 'break-word' }}>
              {rvcRuntime.error}
            </div>
          )}
        </div>

        <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>类型：独立 Python 虚拟环境</span>
          <span>
            加速：
            {rvcRuntime?.cuda_available === true
              ? 'CUDA GPU'
              : rvcRuntime?.cuda_available === false
              ? 'CPU'
              : '自动检测 NVIDIA CUDA'}
          </span>
          <span style={{ color: 'var(--accent-emerald)' }}>
            来源：国内镜像优先（南大/阿里/清华）
          </span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
          {isReady ? (
            <span className="chip" style={{ color: 'var(--accent-emerald)' }}>
              ● 已就绪
            </span>
          ) : isInstalling ? (
            <button
              type="button"
              className="btn btn-danger-soft"
              style={{ height: 28, padding: '0 10px', fontSize: 12 }}
              disabled={rvcRuntimeCancelling}
              title="立即中断安装进程"
              onClick={() => void cancelRvcRuntimeInstall()}
            >
              {rvcRuntimeCancelling ? (
                <>
                  <span className="spin-ring" /> 取消中…
                </>
              ) : (
                <>
                  <Square size={11} /> 取消安装
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 28, padding: '0 11px', fontSize: 12 }}
              onClick={() => void startRvcRuntimeInstall()}
            >
              {isError ? (
                <>
                  <RefreshCw size={12} /> 重试安装
                </>
              ) : (
                <>
                  <Cpu size={12} /> 一键安装环境
                </>
              )}
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderModelRow = (m: ModelItem) => {
    const isReady = m.status === 'ready';
    const isDownloading = m.status === 'downloading';
    const isError = m.status === 'error';
    const isCancelling = Boolean(cancellingIds[m.id]);
    const pct = Math.max(0, Math.min(100, Math.round(m.download_progress ?? 0)));
    const sizeBytes = isReady ? m.size_bytes ?? m.download_size_bytes : m.download_size_bytes ?? m.size_bytes;
    const role = MODEL_ROLE_COPY[m.id];
    const engineColor =
      m.engine === 'uvr5'
        ? 'var(--accent-amber)'
        : m.engine === 'seedvc'
        ? 'var(--accent-cyan)'
        : m.engine === 'rvc'
        ? 'var(--accent-emerald)'
        : 'var(--accent-violet)';
    const rvcMissingHint =
      m.engine === 'rvc' && !isReady && !isDownloading && !isError
        ? '支持一键下载，若网络较慢也可点击「手动导入」直接拖入 hubert_base.pt 与 rmvpe.pt'
        : '';

    return (
      <div key={m.id} className="model-row">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>{m.name}</span>
            {role?.badge && (
              <span
                className="chip"
                style={{
                  color: role.badgeColor || 'var(--text-secondary)',
                  borderColor: role.badgeColor ? undefined : 'var(--border-subtle)',
                  fontSize: 10.5,
                  padding: '1px 6px',
                }}
              >
                {role.badge}
              </span>
            )}
            <span className={`model-status-pill ${m.status}`}>
              {isReady ? (
                <>
                  <span className="status-dot green" /> 已安装
                </>
              ) : isDownloading ? (
                <>
                  <span className="spin-ring" style={{ width: 10, height: 10, color: 'var(--accent-amber)' }} /> 下载中
                </>
              ) : isError ? (
                <>
                  <span className="status-dot red" /> 下载失败
                </>
              ) : (
                '未安装'
              )}
            </span>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              {m.id}
            </span>
          </div>

          {(role?.summary || m.description) && (
            <div
              style={{
                fontSize: 12,
                color: 'var(--text-secondary)',
                marginTop: 5,
                lineHeight: 1.45,
              }}
            >
              {role?.summary || m.description}
            </div>
          )}

          {m.files && m.files.length > 0 && (
            <div
              className="mono"
              style={{
                fontSize: 10.5,
                color: 'var(--text-muted)',
                marginTop: 5,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={m.files.join(' + ')}
            >
              文件：{m.files.join(' + ')}
            </div>
          )}

          {isDownloading && (
            <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 11, color: 'var(--text-secondary)' }}>
                <span>
                  {downloadMessages[m.id] || '正在下载模型权重与依赖…'}
                  {!isCancelling && (
                    <span style={{ color: 'var(--text-muted)', marginLeft: 8 }}>
                      下载慢可随时取消并改用手动导入
                    </span>
                  )}
                </span>
                <span className="mono" style={{ color: 'var(--accent-amber)', flexShrink: 0 }}>{pct}%</span>
              </div>
              <div className="hair-bar" style={{ height: 5 }}>
                <div
                  className="hair-bar-fill"
                  style={{ width: `${pct}%`, background: 'var(--accent-amber)' }}
                />
              </div>
            </div>
          )}

          {rvcMissingHint && (
            <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--accent-amber)' }}>
              {rvcMissingHint}
            </div>
          )}

          {isError && m.download_error && (
            <div style={{ marginTop: 6, fontSize: 11.5, color: '#f0959c', wordBreak: 'break-word' }}>
              {m.download_error}
            </div>
          )}
        </div>

        <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>
            {isReady ? '体积' : '预计体积'}：{formatBytesHuman(sizeBytes)}
          </span>
          <span>采样率：{m.sample_rate ? `${(m.sample_rate / 1000).toFixed(1)} kHz` : '--'}</span>
          <span style={{ color: m.downloadable ? engineColor : 'var(--text-muted)' }}>
            来源：{formatDownloadSource(m.download_source)}
          </span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
          {isReady ? (
            <>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                title="查看或逐个覆盖导入该基础模型文件"
                onClick={() => setImportTarget({ id: m.id, name: m.name })}
              >
                <Upload size={12} /> 手动导入
              </button>
              <span className="chip" style={{ color: 'var(--accent-emerald)' }}>
                ● 已就绪
              </span>
            </>
          ) : isDownloading ? (
            <button
              type="button"
              className="btn btn-danger-soft"
              style={{ height: 28, padding: '0 10px', fontSize: 12 }}
              disabled={isCancelling}
              title="立即中断当前下载任务，之后可改用手动导入或重试"
              onClick={() => void cancelDownload(m.id, m.download_job_id)}
            >
              {isCancelling ? (
                <>
                  <span className="spin-ring" /> 取消中…
                </>
              ) : (
                <>
                  <Square size={11} /> 取消下载
                </>
              )}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn"
                style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                title="逐个文件手动导入，无需手动找文件夹"
                onClick={() => setImportTarget({ id: m.id, name: m.name })}
              >
                <Upload size={12} /> 手动导入
              </button>
              {m.downloadable && (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 28, fontSize: 12 }}
                  onClick={() => void startDownload(m.id)}
                >
                  {isError ? (
                    <>
                      <RefreshCw size={12} /> 重试
                    </>
                  ) : (
                    <>
                      <Download size={12} /> 一键下载
                    </>
                  )}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, overflow: 'hidden' }}>
          <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }}>模型管理</span>
          <span className="slash-sep">/</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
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
                个人导入的 <strong style={{ color: 'var(--text-primary)' }}>{userRvcVoiceCount} 个 RVC 音色模型</strong> 已归类到「音色库」，本页仅管理底层推理引擎与基础权重。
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

          {/* Category filter bar */}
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
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {section.meta.summary}
                    </span>
                  </div>
                  <span
                    className="mono"
                    style={{
                      fontSize: 11,
                      color: section.readyCount === section.totalCount ? 'var(--accent-emerald)' : 'var(--accent-amber)',
                      flexShrink: 0,
                    }}
                  >
                    已就绪 {section.readyCount} / {section.totalCount}
                  </span>
                </div>
                <div className="data-list">
                  {section.includeRuntimeRow && renderRvcRuntimeRow()}
                  {section.items.map(renderModelRow)}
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
