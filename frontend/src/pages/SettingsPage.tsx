import React, { useEffect, useState } from 'react';
import { Cloud, FolderOpen, Laptop, Trash2 } from 'lucide-react';
import { useSettingsStore } from '@/stores/settingsStore';
import { isTauriDesktop, openFolderDesktop, pickDirectoryDesktop } from '@/utils/desktopBridge';
import { ConfirmModal } from '@/components/ConfirmModal';

export const SettingsPage: React.FC = () => {
  const settings = useSettingsStore();
  const [modelRoot, setModelRoot] = useState('');
  const [runtimeRoot, setRuntimeRoot] = useState('');
  const [savingPaths, setSavingPaths] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirmClean, setConfirmClean] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  useEffect(() => {
    void settings.loadStoragePaths();
  }, []);

  useEffect(() => {
    setModelRoot(settings.storagePaths?.model_root ?? settings.runtime.model_root ?? '');
    setRuntimeRoot(settings.storagePaths?.runtime_root ?? settings.runtime.storage_root ?? '');
  }, [settings.storagePaths, settings.runtime.model_root, settings.runtime.storage_root]);

  const diag = settings.runtime.diagnostics;
  const cudaOk = diag ? diag.cuda_ready : Boolean(settings.runtime.gpu?.available);
  const ffOk = diag ? diag.ffmpeg_available : null;
  const logDir = settings.storagePaths?.log_dir ?? settings.runtime.log_dir ?? '';
  const mdFree = settings.storagePaths?.disk?.models?.free_gb;
  const rtFree = settings.storagePaths?.disk?.runtime?.free_gb;

  const handleSavePaths = async () => {
    setSavingPaths(true);
    setNotice('');
    try {
      const updated = await settings.saveStoragePaths({
        model_root: modelRoot.trim() || null,
        runtime_root: runtimeRoot.trim() || null,
      });
      setNotice(updated.requires_restart ? '目录设置已保存，重启应用后生效' : '目录设置已保存');
    } catch (err) {
      setNotice(err instanceof Error ? `保存失败：${err.message}` : '保存失败');
    } finally {
      setSavingPaths(false);
    }
  };

  const handleOpenFolder = async (pathStr: string) => {
    const res = await openFolderDesktop(pathStr);
    if (res === 'copied') setNotice(`已复制路径到剪贴板：${pathStr}`);
  };

  const handleConfirmClean = async () => {
    setCleaning(true);
    try {
      const res = await settings.cleanupPreviews();
      setNotice(`已清理 ${res.deleted_files} 个临时试听文件，释放 ${res.freed_mb} MB`);
      setConfirmClean(false);
    } catch (err) {
      setNotice(err instanceof Error ? `清理失败：${err.message}` : '清理失败');
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div className="scroll-page">
      <div style={{ maxWidth: 880, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>系统设置</h1>
          <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            纯个人工具，无账号体系；支持桌面本地显卡与个人自建云端节点自由切换
          </p>
        </div>

        {/* Mode Switch */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <button
            type="button"
            onClick={() => settings.setRuntimeMode('desktop')}
            style={{
              padding: 14,
              borderRadius: 8,
              textAlign: 'left',
              cursor: 'pointer',
              background: settings.runtimeMode === 'desktop' ? 'var(--bg-panel-elevated)' : 'var(--bg-panel)',
              border:
                settings.runtimeMode === 'desktop'
                  ? '1px solid var(--accent-amber)'
                  : '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5, fontWeight: 600 }}>
              <Laptop size={15} color="var(--accent-amber)" /> 桌面端（本地显卡）
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 5 }}>
              连接本机推理服务，支持实时麦克风变声、本地存储与低延迟监听
            </div>
          </button>

          <button
            type="button"
            onClick={() => settings.setRuntimeMode('cloud')}
            style={{
              padding: 14,
              borderRadius: 8,
              textAlign: 'left',
              cursor: 'pointer',
              background: settings.runtimeMode === 'cloud' ? 'var(--bg-panel-elevated)' : 'var(--bg-panel)',
              border:
                settings.runtimeMode === 'cloud'
                  ? '1px solid var(--accent-cyan)'
                  : '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5, fontWeight: 600 }}>
              <Cloud size={15} color="var(--accent-cyan)" /> 云端（个人远程节点）
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 5 }}>
              连接个人部署的远程 GPU 服务器，免账号登录，无独显也可使用
            </div>
          </button>
        </div>

        {settings.runtimeMode === 'desktop' ? (
          <>
            {/* Hardware Diagnostics */}
            <div className="studio-panel" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13.5, fontWeight: 600 }}>运行环境自检</span>
                <span className="chip mono">
                  {diag?.desktop_packaged ? '独立安装包模式' : isTauriDesktop() ? '桌面应用模式' : '开发联调模式'}
                </span>
              </div>
              <div className="kv-grid">
                <div className="kv-box">
                  <div className="kv-k">NVIDIA CUDA 显卡</div>
                  <div className="kv-v" style={{ color: cudaOk ? 'var(--accent-emerald)' : '#f0959c' }}>
                    {cudaOk ? settings.runtime.gpu?.name ?? 'CUDA 已就绪' : '未检测到独显'}
                  </div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">FFmpeg 音频引擎</div>
                  <div className="kv-v" style={{ color: ffOk === false ? '#f0959c' : 'var(--accent-emerald)' }}>
                    {ffOk === null ? '已就绪' : ffOk ? '已就绪' : '未检测到'}
                  </div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">本地模型就绪</div>
                  <div className="kv-v mono">
                    {settings.readyModelCount} / {settings.totalCatalogCount} 个
                  </div>
                </div>
                <div className="kv-box">
                  <div className="kv-k">可用磁盘空间</div>
                  <div className="kv-v mono">{settings.runtime.disk_free_gb ?? rtFree ?? '--'} GB</div>
                </div>
              </div>
            </div>

            {/* Storage Paths */}
            <div className="studio-panel" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>本地存储与目录设置</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    可将大模型与工程音频指定到剩余空间更大的磁盘（修改后重启生效）
                  </div>
                </div>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 28, fontSize: 12 }}
                  disabled={!settings.backendLive}
                  onClick={() => setConfirmClean(true)}
                >
                  <Trash2 size={13} /> 清理试听缓存
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)' }}>
                  <span>模型存储目录（UVR5 / Seed-VC / CosyVoice3）</span>
                  {mdFree != null && <span className="mono" style={{ color: 'var(--text-muted)' }}>剩余 {mdFree} GB</span>}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="field-input mono"
                    value={modelRoot}
                    onChange={(e) => setModelRoot(e.target.value)}
                    placeholder="例如 D:\SongVoiceData\models"
                  />
                  {isTauriDesktop() && (
                    <button
                      type="button"
                      className="btn"
                      onClick={async () => {
                        const p = await pickDirectoryDesktop('选择模型存储目录');
                        if (p) setModelRoot(p);
                      }}
                    >
                      浏览
                    </button>
                  )}
                  <button type="button" className="btn btn-ghost" onClick={() => void handleOpenFolder(modelRoot)}>
                    <FolderOpen size={13} /> 打开
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)' }}>
                  <span>工程与缓存目录（数据库、原唱与混音产物）</span>
                  {rtFree != null && <span className="mono" style={{ color: 'var(--text-muted)' }}>剩余 {rtFree} GB</span>}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="field-input mono"
                    value={runtimeRoot}
                    onChange={(e) => setRuntimeRoot(e.target.value)}
                    placeholder="例如 D:\SongVoiceData\runtime"
                  />
                  {isTauriDesktop() && (
                    <button
                      type="button"
                      className="btn"
                      onClick={async () => {
                        const p = await pickDirectoryDesktop('选择工程与缓存目录');
                        if (p) setRuntimeRoot(p);
                      }}
                    >
                      浏览
                    </button>
                  )}
                  <button type="button" className="btn btn-ghost" onClick={() => void handleOpenFolder(runtimeRoot)}>
                    <FolderOpen size={13} /> 打开
                  </button>
                </div>
              </div>

              {logDir && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>运行日志目录</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input className="field-input mono" value={logDir} readOnly />
                    <button type="button" className="btn btn-ghost" onClick={() => void handleOpenFolder(logDir)}>
                      <FolderOpen size={13} /> 打开
                    </button>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingTop: 4 }}>
                <span style={{ fontSize: 11.5, color: notice ? 'var(--accent-amber)' : 'var(--text-muted)' }}>
                  {notice || (settings.storagePaths?.requires_restart ? '目录配置已更新，重启应用后生效' : '')}
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!settings.backendLive || savingPaths}
                  onClick={() => void handleSavePaths()}
                >
                  {savingPaths ? '保存中…' : '保存目录设置'}
                </button>
              </div>
            </div>

            {/* Local API URL */}
            <div className="studio-panel" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>本地服务连接</div>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, color: 'var(--text-secondary)' }}>
                <span>本地接口地址</span>
                <input
                  className="field-input mono"
                  value={settings.desktopApiUrl}
                  onChange={(e) => settings.updateSettings({ desktopApiUrl: e.target.value })}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="btn" onClick={() => void settings.probeBackend()}>
                  探测本地服务
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="studio-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>个人云端节点配置</div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, color: 'var(--text-secondary)' }}>
              <span>云端服务地址</span>
              <input
                className="field-input mono"
                value={settings.cloudApiUrl}
                onChange={(e) => settings.updateSettings({ cloudApiUrl: e.target.value })}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, color: 'var(--text-secondary)' }}>
              <span>个人访问密钥（选填，无账号体系）</span>
              <input
                type="password"
                className="field-input mono"
                placeholder="未设置"
                value={settings.cloudAccessKey}
                onChange={(e) => settings.updateSettings({ cloudAccessKey: e.target.value })}
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-primary" onClick={() => void settings.probeBackend()}>
                测试云端节点连通性
              </button>
            </div>
          </div>
        )}
      </div>

      <ConfirmModal
        open={confirmClean}
        title="清理试听缓存"
        message="确定清理所有工程的临时试听片段缓存吗？"
        detail="仅删除临时试听片段（preview），不会删除原唱、人声干声、伴奏、变声人声或混音成品。"
        confirmLabel="开始清理"
        busy={cleaning}
        onCancel={() => setConfirmClean(false)}
        onConfirm={handleConfirmClean}
      />
    </div>
  );
};
