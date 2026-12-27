import React from 'react';
import { Cloud, FolderCog, Laptop, Trash } from 'lucide-react';
import { useSettingsStore } from '@/stores/settingsStore';

export const SettingsPage: React.FC = () => {
  const settings = useSettingsStore();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 1080, margin: '0 auto' }}>
      <div>
        <h1 style={{ margin: 0, fontSize: 22 }}>系统设置</h1>
        <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
          根据服务端返回的运行模式与能力清单，自动切换桌面本地存储或云端配置
        </p>
      </div>

      {/* Mode Switch Card */}
      <div className="studio-panel" style={{ padding: 20, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
        <button
          onClick={() => settings.setRuntimeMode('desktop')}
          style={{
            padding: 16,
            borderRadius: 14,
            textAlign: 'left',
            cursor: 'pointer',
            background:
              settings.runtimeMode === 'desktop' ? 'rgba(245,166,35,0.12)' : 'rgba(255,255,255,0.02)',
            border:
              settings.runtimeMode === 'desktop'
                ? '1px solid var(--border-amber)'
                : '1px solid var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          <Laptop size={18} color="#f5a623" />
          <div style={{ fontSize: 15, fontWeight: 600, marginTop: 8 }}>桌面端模式（本地显卡）</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            本地 FastAPI + 本地 GPU Worker + SQLite + 本地文件系统，支持低延迟实时变声
          </div>
        </button>

        <button
          onClick={() => settings.setRuntimeMode('cloud')}
          style={{
            padding: 16,
            borderRadius: 14,
            textAlign: 'left',
            cursor: 'pointer',
            background:
              settings.runtimeMode === 'cloud' ? 'rgba(56,189,248,0.12)' : 'rgba(255,255,255,0.02)',
            border:
              settings.runtimeMode === 'cloud'
                ? '1px solid var(--border-cyan)'
                : '1px solid var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          <Cloud size={18} color="#38bdf8" />
          <div style={{ fontSize: 15, fontWeight: 600, marginTop: 8 }}>云端模式（个人远程节点）</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            连接个人自建的云端 GPU 服务与文件存储，免账号登录，浏览器直接发起分离与变声
          </div>
        </button>
      </div>

      {/* Adaptive Storage / Cloud Config */}
      {settings.runtimeMode === 'desktop' ? (
        <div className="studio-panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 600 }}>
            <FolderCog size={16} color="#f5a623" /> 桌面端本地目录配置
          </div>

          {[
            ['默认项目目录', 'projectDir', settings.projectDir],
            ['默认导出目录', 'exportDir', settings.exportDir],
            ['模型权重目录', 'modelDir', settings.modelDir],
            ['缓存目录', 'cacheDir', settings.cacheDir],
          ].map(([label, key, val]) => (
            <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
              <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
              <input
                className="mono"
                value={val}
                onChange={(e) => settings.updateSettings({ [key]: e.target.value })}
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: '#0a0d13',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-medium)',
                  fontSize: 12,
                }}
              />
            </label>
          ))}

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button className="btn">
              <Trash size={14} /> 清理本地推理缓存 (约 1.8 GB)
            </button>
          </div>
        </div>
      ) : (
        <div className="studio-panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 600 }}>
            <Cloud size={16} color="#38bdf8" /> 个人云端节点配置
          </div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
            <span style={{ color: 'var(--text-secondary)' }}>云端服务地址</span>
            <input
              className="mono"
              value={settings.cloudApiUrl}
              onChange={(e) => settings.updateSettings({ cloudApiUrl: e.target.value })}
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: '#0a0d13',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-medium)',
                fontSize: 12,
              }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
            <span style={{ color: 'var(--text-secondary)' }}>个人访问密钥（选填，用于保护自建接口，无账号体系）</span>
            <input
              type="password"
              className="mono"
              placeholder="未设置（内网或隧道直连可留空）"
              value={settings.cloudAccessKey}
              onChange={(e) => settings.updateSettings({ cloudAccessKey: e.target.value })}
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: '#0a0d13',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-medium)',
                fontSize: 12,
              }}
            />
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button className="btn btn-cyan" onClick={() => settings.probeBackend()}>
              测试云端节点连通性
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
