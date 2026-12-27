import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Clock,
  Disc3,
  MessageSquareText,
  Mic,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersHorizontal,
  AudioWaveform,
} from 'lucide-react';
import { useSettingsStore } from '@/stores/settingsStore';
import { ConfirmModal } from '@/components/ConfirmModal';

const LS_RAIL_COLLAPSED = 'svs_rail_collapsed';

const NAV_GROUPS = [
  {
    label: '创作',
    items: [
      { to: '/projects', label: '歌曲工作台', icon: AudioWaveform, matchPrefix: '/projects' },
      { to: '/realtime', label: '实时变声', icon: Mic },
      { to: '/dubbing', label: '文本配音', icon: MessageSquareText },
    ],
  },
  {
    label: '资产与引擎',
    items: [
      { to: '/voices', label: '音色库', icon: Disc3 },
      { to: '/models', label: '模型管理', icon: Package },
      { to: '/history', label: '任务历史', icon: Clock },
    ],
  },
  {
    label: '环境',
    items: [{ to: '/settings', label: '系统设置', icon: SlidersHorizontal }],
  },
];

function pageTitleForPath(pathname: string): string {
  if (pathname.startsWith('/projects')) return '歌曲工作台';
  if (pathname.startsWith('/realtime')) return '实时变声';
  if (pathname.startsWith('/dubbing')) return '文本配音';
  if (pathname.startsWith('/voices')) return '音色库';
  if (pathname.startsWith('/models')) return '模型管理';
  if (pathname.startsWith('/history')) return '任务历史';
  if (pathname.startsWith('/settings')) return '系统设置';
  return '工作台';
}

export const AppShell: React.FC = () => {
  const {
    runtimeMode,
    runtime,
    backendLive,
    readyModelCount,
    totalCatalogCount,
    setRuntimeMode,
    probeBackend,
  } = useSettingsStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LS_RAIL_COLLAPSED) === '1';
    } catch {
      return false;
    }
  });

  const toggleRail = () => {
    setRailCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LS_RAIL_COLLAPSED, next ? '1' : '0');
      } catch {}
      window.setTimeout(() => window.dispatchEvent(new Event('resize')), 180);
      return next;
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleRail();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    void probeBackend();
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void probeBackend();
      }
    }, 4500);
    return () => window.clearInterval(timer);
  }, [probeBackend]);

  const vramUsedGb = ((runtime.gpu?.vram_used_mb ?? 0) / 1024).toFixed(1);
  const vramTotalGb = ((runtime.gpu?.vram_total_mb ?? 12200) / 1024).toFixed(1);
  const vramPct = runtime.gpu?.vram_total_mb
    ? Math.min(100, Math.round(((runtime.gpu.vram_used_mb ?? 0) / runtime.gpu.vram_total_mb) * 100))
    : 0;
  const gpuUtilPct = typeof runtime.gpu?.utilization_pct === 'number' ? runtime.gpu.utilization_pct : null;
  const gpuTemp = typeof runtime.gpu?.temperature_c === 'number' ? runtime.gpu.temperature_c : null;
  const cudaReady = runtime.diagnostics ? runtime.diagnostics.cuda_ready : Boolean(runtime.gpu?.available);

  const showNoCudaModal = !onboardingDismissed && backendLive && runtimeMode === 'desktop' && !cudaReady;
  const showNoModelsModal =
    !onboardingDismissed &&
    backendLive &&
    runtimeMode === 'desktop' &&
    cudaReady &&
    totalCatalogCount > 0 &&
    readyModelCount === 0;

  return (
    <div className={`studio-shell ${runtimeMode === 'cloud' ? 'mode-cloud' : ''}`}>
      {/* 44px Clean Top App Bar (Zero Project Leakage) */}
      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="rail-toggle-btn"
            onClick={toggleRail}
            title={railCollapsed ? '展开侧边栏（Ctrl+B）' : '收起侧边栏（Ctrl+B）'}
            aria-label={railCollapsed ? '展开侧边栏' : '收起侧边栏'}
            aria-expanded={!railCollapsed}
          >
            {railCollapsed ? <PanelLeftOpen size={16} strokeWidth={1.7} /> : <PanelLeftClose size={16} strokeWidth={1.7} />}
          </button>
          <img className="brand-mark" src="/assets/brand-logo.jpg" alt="声音研究中心" />
          <span className="brand-name">声音研究中心</span>
          <span className="slash-sep">/</span>
          <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 500 }}>
            {pageTitleForPath(location.pathname)}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="seg" role="group" aria-label="运行模式">
            <button
              type="button"
              className={`seg-item ${runtimeMode === 'desktop' ? 'active' : ''}`}
              onClick={() => setRuntimeMode('desktop')}
            >
              桌面端
            </button>
            <button
              type="button"
              className={`seg-item ${runtimeMode === 'cloud' ? 'active' : ''}`}
              onClick={() => setRuntimeMode('cloud')}
            >
              云端
            </button>
          </div>

          <button
            type="button"
            className="node-status mono"
            onClick={() => void probeBackend()}
            title="点击探测服务连接状态"
          >
            <span className={`status-dot ${backendLive ? 'green' : ''}`} />
            <span>
              {runtimeMode === 'cloud'
                ? backendLive
                  ? `云端已连接 · ${runtime.latency_ms ?? 24} ms`
                  : '云端未连接'
                : backendLive
                ? '本地服务已连接'
                : '未连接后端'}
            </span>
          </button>
        </div>
      </header>

      {/* Main Studio Body */}
      <div className="workspace-body">
        <aside className={`rail ${railCollapsed ? 'collapsed' : ''}`}>
          <div>
            {NAV_GROUPS.map((group, gIdx) => (
              <div key={group.label}>
                <div
                  className={`rail-section-label ${gIdx === 0 ? 'first-group' : ''}`}
                  style={gIdx > 0 && !railCollapsed ? { marginTop: 10 } : undefined}
                >
                  {group.label}
                </div>
                <nav className="rail-nav">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const matchActive = item.matchPrefix
                      ? location.pathname.startsWith(item.matchPrefix)
                      : location.pathname === item.to;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        title={railCollapsed ? item.label : undefined}
                        className={`rail-item ${matchActive ? 'active' : ''}`}
                      >
                        <Icon size={16} strokeWidth={1.6} style={{ flexShrink: 0 }} />
                        <span className="rail-item-label">{item.label}</span>
                      </NavLink>
                    );
                  })}
                </nav>
              </div>
            ))}
          </div>

          {/* Compact Hardware Telemetry Block */}
          {railCollapsed ? (
            <div
              className="hw-dock-mini"
              title={`${runtime.gpu?.name ?? '未连接'} · 显存 ${vramUsedGb}/${vramTotalGb} GB${gpuUtilPct != null ? ` · 核心 ${gpuUtilPct}%` : ''}${gpuTemp != null ? ` · ${gpuTemp}°C` : ''} · ${readyModelCount} 模型`}
            >
              <span className={`status-dot ${backendLive ? 'green' : ''}`} />
              <div className="hair-bar" style={{ width: '100%' }}>
                <div
                  className="hair-bar-fill"
                  style={{
                    width: `${vramPct}%`,
                    background: runtimeMode === 'cloud' ? 'var(--accent-cyan)' : 'var(--accent-amber)',
                  }}
                />
              </div>
              <span className="mono" style={{ fontSize: 9.5, color: 'var(--text-secondary)' }}>
                {gpuTemp != null ? `${gpuTemp}°` : `${vramPct}%`}
              </span>
            </div>
          ) : (
            <div className="hw-dock">
              <div className="hw-head">
                <span>{runtimeMode === 'desktop' ? '本地显卡' : '远程节点'}</span>
                {gpuTemp != null && (
                  <span className="mono" style={{ color: gpuTemp >= 80 ? 'var(--accent-rose)' : 'var(--accent-emerald)' }}>
                    {gpuTemp}°C
                  </span>
                )}
              </div>
              <div className="hw-name" title={runtime.gpu?.name ?? '未连接'}>
                {runtime.gpu?.name?.replace(/^NVIDIA GeForce\s+/i, '') ?? '未连接本地服务'}
              </div>
              <div>
                <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  <span>显存占用</span>
                  <span style={{ color: 'var(--text-primary)' }}>
                    {vramUsedGb} / {vramTotalGb} GB
                  </span>
                </div>
                <div className="hair-bar">
                  <div
                    className="hair-bar-fill"
                    style={{
                      width: `${vramPct}%`,
                      background: runtimeMode === 'cloud' ? 'var(--accent-cyan)' : 'var(--text-primary)',
                    }}
                  />
                </div>
              </div>
              {gpuUtilPct != null && (
                <div>
                  <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                    <span>GPU 核心</span>
                    <span style={{ color: 'var(--text-primary)' }}>{gpuUtilPct}%</span>
                  </div>
                  <div className="hair-bar">
                    <div className="hair-bar-fill" style={{ width: `${gpuUtilPct}%`, background: 'var(--accent-cyan)' }} />
                  </div>
                </div>
              )}
              <div className="hw-foot mono">
                <span>{runtime.disk_free_gb != null ? `${runtime.disk_free_gb} GB 可用` : '免账号模式'}</span>
                <span>{readyModelCount} 模型</span>
              </div>
            </div>
          )}
        </aside>

        <main className="stage">
          <Outlet />
        </main>
      </div>

      {/* Desktop First-Run Hardware & Model Onboarding */}
      <ConfirmModal
        open={showNoCudaModal}
        title="未检测到 NVIDIA CUDA 独显"
        message="本地人声分离、Seed-VC 变声与 CosyVoice3 配音需要 NVIDIA CUDA 显卡支持（推荐 ≥ 6 GB 显存）。"
        detail="你可以继续以本地模式浏览，或在「系统设置」切换到个人云端 GPU 节点使用全部推理功能。"
        confirmLabel="前往配置云端节点"
        cancelLabel="稍后再说"
        onCancel={() => setOnboardingDismissed(true)}
        onConfirm={() => {
          setOnboardingDismissed(true);
          setRuntimeMode('cloud');
          navigate('/settings');
        }}
      />

      <ConfirmModal
        open={showNoModelsModal}
        title="欢迎使用声音研究中心"
        message={`硬件环境已就绪（${runtime.gpu?.name ?? 'CUDA GPU'}），尚未检测到本地模型权重。`}
        detail="独立安装包不含大体积模型文件，首次使用请前往「模型管理」按需一键下载 UVR5、Seed-VC 或 CosyVoice3 模型。"
        confirmLabel="前往模型管理"
        cancelLabel="稍后再说"
        onCancel={() => setOnboardingDismissed(true)}
        onConfirm={() => {
          setOnboardingDismissed(true);
          navigate('/models');
        }}
      />
    </div>
  );
};
