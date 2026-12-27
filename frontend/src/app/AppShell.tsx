import React, { useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  Cloud,
  Cpu,
  FolderClock,
  HardDrive,
  Laptop,
  Library,
  MessageSquareText,
  Mic,
  Music4,
  Package,
  Settings,
  Wifi,
} from 'lucide-react';
import { useSettingsStore } from '@/stores/settingsStore';

const NAV_ITEMS = [
  { to: '/projects/new', label: '歌曲工作台', sub: '分离 · 变声 · 混音', icon: Music4 },
  { to: '/realtime', label: '实时变声', sub: '低延迟麦克风', icon: Mic },
  { to: '/dubbing', label: '文本配音', sub: 'CosyVoice3 合成', icon: MessageSquareText },
  { to: '/voices', label: '音色库', sub: '模型与参考音色', icon: Library },
  { to: '/models', label: '模型管理', sub: '权重与显存状态', icon: Package },
  { to: '/history', label: '任务历史', sub: '项目与导出记录', icon: FolderClock },
  { to: '/settings', label: '系统设置', sub: '路径 · 模式 · 参数', icon: Settings },
];

export const AppShell: React.FC = () => {
  const { runtimeMode, runtime, backendLive, setRuntimeMode, probeBackend } = useSettingsStore();
  const location = useLocation();

  useEffect(() => {
    probeBackend();
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void probeBackend();
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [probeBackend]);

  const vramPct = runtime.gpu?.vram_total_mb
    ? Math.round(((runtime.gpu.vram_used_mb ?? 0) / runtime.gpu.vram_total_mb) * 100)
    : 0;
  const gpuUtilPct = typeof runtime.gpu?.utilization_pct === 'number' ? runtime.gpu.utilization_pct : null;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: 'var(--bg-void)',
      }}
    >
      {/* Adaptive Top Chrome: Desktop Frameless Window Bar vs Cloud Web Header */}
      <header
        style={{
          height: 52,
          padding: '0 18px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid var(--border-subtle)',
          background: 'rgba(9, 11, 16, 0.85)',
          backdropFilter: 'blur(16px)',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <img
            src="/assets/brand-logo.jpg"
            alt="Song Voice Studio"
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              objectFit: 'cover',
              border: '1px solid var(--border-amber)',
              boxShadow: '0 0 14px var(--accent-amber-glow)',
            }}
          />
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: '-0.01em' }}>
              声音研究中心{' '}
              <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>· 专业歌曲变声工作台</span>
            </div>
          </div>

          <span
            style={{
              marginLeft: 8,
              padding: '3px 9px',
              borderRadius: 999,
              fontSize: 11,
              background:
                runtimeMode === 'desktop'
                  ? 'rgba(245, 166, 35, 0.14)'
                  : 'rgba(56, 189, 248, 0.14)',
              border:
                runtimeMode === 'desktop'
                  ? '1px solid rgba(245, 166, 35, 0.35)'
                  : '1px solid rgba(56, 189, 248, 0.35)',
              color: runtimeMode === 'desktop' ? 'var(--accent-amber-bright)' : '#7dd3fc',
            }}
          >
            {runtimeMode === 'desktop' ? '桌面端 · 本地显卡' : '云端 · 个人远程节点'}
          </span>
        </div>

        {/* Mode Switcher & Live Runtime Telemetry */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            className="studio-well"
            style={{ display: 'inline-flex', padding: 3, gap: 3, borderRadius: 10 }}
          >
            <button
              onClick={() => setRuntimeMode('desktop')}
              className="btn"
              style={{
                height: 28,
                padding: '0 10px',
                fontSize: 12,
                border: 'none',
                background:
                  runtimeMode === 'desktop' ? 'rgba(245,166,35,0.2)' : 'transparent',
                color:
                  runtimeMode === 'desktop' ? 'var(--accent-amber-bright)' : 'var(--text-secondary)',
              }}
            >
              <Laptop size={13} /> 桌面端
            </button>
            <button
              onClick={() => setRuntimeMode('cloud')}
              className="btn"
              style={{
                height: 28,
                padding: '0 10px',
                fontSize: 12,
                border: 'none',
                background:
                  runtimeMode === 'cloud' ? 'rgba(56,189,248,0.2)' : 'transparent',
                color: runtimeMode === 'cloud' ? '#7dd3fc' : 'var(--text-secondary)',
              }}
            >
              <Cloud size={13} /> 云端
            </button>
          </div>

          {runtimeMode === 'cloud' ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '4px 10px',
                borderRadius: 999,
                background: 'rgba(56,189,248,0.08)',
                border: '1px solid rgba(56,189,248,0.25)',
                fontSize: 12,
              }}
            >
              <Wifi size={13} color="#38bdf8" />
              <span>自建云端节点</span>
              <span className="mono" style={{ color: '#7dd3fc', fontSize: 11 }}>
                延迟 {runtime.latency_ms ?? 24} ms
              </span>
            </div>
          ) : (
            <div
              className="mono"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 11,
                color: 'var(--text-secondary)',
              }}
            >
              <span
                className="led-dot live"
                style={{ background: backendLive ? 'var(--accent-emerald)' : 'var(--accent-amber)' }}
              />
              {backendLive ? '127.0.0.1:8000 已连接' : '本地演示模式'}
            </div>
          )}
        </div>
      </header>

      {/* Main Studio Body */}
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        {/* Left Navigation Rail */}
        <aside
          style={{
            width: 236,
            padding: 14,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            borderRight: '1px solid var(--border-subtle)',
            background: 'rgba(11, 13, 18, 0.85)',
            flexShrink: 0,
          }}
        >
          <nav style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isWorkbench =
                item.to === '/projects/new' && location.pathname.startsWith('/projects');
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  style={({ isActive }) => {
                    const active = isActive || isWorkbench;
                    return {
                      display: 'flex',
                      alignItems: 'center',
                      gap: 11,
                      padding: '10px 12px',
                      borderRadius: 12,
                      textDecoration: 'none',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      background: active
                        ? 'linear-gradient(90deg, rgba(245,166,35,0.16), rgba(245,166,35,0.03))'
                        : 'transparent',
                      border: active
                        ? '1px solid rgba(245,166,35,0.32)'
                        : '1px solid transparent',
                      transition: 'all 0.18s var(--ease-studio)',
                    };
                  }}
                >
                  <Icon size={17} />
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>{item.label}</span>
                    <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {item.sub}
                    </span>
                  </div>
                </NavLink>
              );
            })}
          </nav>

          {/* Bottom Hardware / Cloud Telemetry Dock */}
          <div className="studio-well" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 600 }}>
                <Cpu size={13} color={runtimeMode === 'desktop' ? '#f5a623' : '#38bdf8'} />
                {runtimeMode === 'desktop' ? '本地显卡状态' : '个人云端显卡'}
              </span>
              <span style={{ fontSize: 10.5, color: 'var(--accent-emerald)' }}>
                在线
              </span>
            </div>

            <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.35 }}>
              {runtime.gpu?.name ?? 'CPU 模式'}
            </div>

            <div>
              <div
                className="mono"
                style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, marginBottom: 4 }}
              >
                <span style={{ color: 'var(--text-muted)' }}>显存占用</span>
                <span>
                  {((runtime.gpu?.vram_used_mb ?? 0) / 1024).toFixed(1)} /{' '}
                  {((runtime.gpu?.vram_total_mb ?? 12288) / 1024).toFixed(0)} GB
                </span>
              </div>
              <div style={{ height: 5, borderRadius: 99, background: 'rgba(255,255,255,0.07)', overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${vramPct}%`,
                    height: '100%',
                    background:
                      runtimeMode === 'desktop'
                        ? 'linear-gradient(90deg, #f5a623, #fb923c)'
                        : 'linear-gradient(90deg, #38bdf8, #a78bfa)',
                  }}
                />
              </div>
            </div>

            <div
              className="mono"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 10,
                color: 'var(--text-muted)',
                paddingTop: 6,
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              {runtimeMode === 'desktop' ? (
                <>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <HardDrive size={11} /> 剩余 {runtime.disk_free_gb ?? 214} GB
                  </span>
                  <span>
                    {gpuUtilPct !== null ? `核心 ${gpuUtilPct}% · ` : ''}
                    {runtime.gpu?.temperature_c != null ? `${runtime.gpu.temperature_c}°C` : '--°C'}
                  </span>
                </>
              ) : (
                <>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Activity size={11} /> 队列 {runtime.queue_depth ?? 0} 任务
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Wifi size={11} /> {runtime.latency_ms ?? 24}ms
                  </span>
                </>
              )}
            </div>
          </div>
        </aside>

        {/* Scrollable Workspace Content */}
        <main
          style={{
            flex: 1,
            minWidth: 0,
            overflowY: 'auto',
            padding: '20px 24px 32px',
          }}
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
};
