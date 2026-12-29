import React from 'react';
import { Cpu, RefreshCw, Square } from 'lucide-react';
import type { RvcRuntimeStatus } from '@/types/api';

export interface RvcRuntimeRowProps {
  rvcRuntime: RvcRuntimeStatus | null;
  cancelling: boolean;
  onStartInstall: () => void;
  onCancelInstall: () => void;
}

export const RvcRuntimeRow: React.FC<RvcRuntimeRowProps> = ({
  rvcRuntime,
  cancelling,
  onStartInstall,
  onCancelInstall,
}) => {
  const status = rvcRuntime?.status ?? 'not_installed';
  const isReady = Boolean(rvcRuntime?.installed || status === 'ready');
  const isInstalling = status === 'installing';
  const isError = status === 'error';
  const pct = Math.max(0, Math.min(100, Math.round(rvcRuntime?.progress ?? 0)));
  const recentLogs = (rvcRuntime?.logs ?? []).slice(-4);
  const envPath = isReady
    ? rvcRuntime?.python_executable || '.venv-rvc'
    : rvcRuntime?.target_venv_dir || '.venv-rvc';

  return (
    <div className="model-row">
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>RVC 独立推理环境（rvc-python）</span>
          <span className="chip" style={{ color: 'var(--accent-emerald)', fontSize: 10.5, padding: '1px 6px' }}>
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
              <span className="mono" style={{ color: 'var(--accent-amber)', flexShrink: 0 }}>
                {pct}%
              </span>
            </div>
            <div className="hair-bar" style={{ height: 5 }}>
              <div className="hair-bar-fill" style={{ width: `${pct}%`, background: 'var(--accent-amber)' }} />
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
        <span style={{ color: 'var(--accent-emerald)' }}>来源：国内镜像优先（南大/阿里/清华）</span>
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
            disabled={cancelling}
            title="立即中断安装进程"
            onClick={onCancelInstall}
          >
            {cancelling ? (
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
            onClick={onStartInstall}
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
