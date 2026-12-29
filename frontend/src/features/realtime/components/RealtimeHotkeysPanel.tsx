import React from 'react';
import { Keyboard, Power, Repeat, ShieldAlert } from 'lucide-react';

interface RealtimeHotkeysPanelProps {
  sessionEnabled: boolean;
  bypassed: boolean;
  pttMode: boolean;
  pttKey: string;
  nextKey: string;
  hotkeysConnected: boolean;
  hotkeyStatus: string;
  onToggleBypass: (enabled: boolean) => void;
  onPttModeChange: (enabled: boolean) => void;
  onPttKeyChange: (key: string) => void;
  onNextKeyChange: (key: string) => void;
  onConnectHotkeys: () => void;
  onDisconnectHotkeys: () => void;
  onSwitchNextVoice: () => void;
}

export const RealtimeHotkeysPanel: React.FC<RealtimeHotkeysPanelProps> = ({
  sessionEnabled,
  bypassed,
  pttMode,
  pttKey,
  nextKey,
  hotkeysConnected,
  hotkeyStatus,
  onToggleBypass,
  onPttModeChange,
  onPttKeyChange,
  onNextKeyChange,
  onConnectHotkeys,
  onDisconnectHotkeys,
  onSwitchNextVoice,
}) => {
  return (
    <div className="studio-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 14 }}>
          <Keyboard size={15} color="var(--accent-amber)" /> 全局快捷键与原声旁路
        </span>
        <span
          className="chip"
          style={{
            fontSize: 11,
            borderColor: hotkeysConnected ? 'rgba(52,211,153,0.5)' : undefined,
            color: hotkeysConnected ? '#6ee7b7' : 'var(--text-muted)',
          }}
        >
          {hotkeyStatus}
        </span>
      </div>

      {/* Manual bypass + quick next voice */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          className={bypassed ? 'btn btn-accent' : 'btn btn-ghost'}
          disabled={!sessionEnabled}
          onClick={() => onToggleBypass(!bypassed)}
        >
          <ShieldAlert size={13} /> {bypassed ? '当前：原声旁路（点击恢复变声）' : '当前：变声输出（点击切换原声）'}
        </button>

        <button type="button" className="btn btn-ghost" onClick={onSwitchNextVoice}>
          <Repeat size={13} /> 切换下一音色
        </button>
      </div>

      {/* Hotkey bindings */}
      <div className="studio-well" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
          <input type="checkbox" checked={pttMode} onChange={(e) => onPttModeChange(e.target.checked)} />
          开启按住变声模式 (PTT：按下输出变声，松开 / 窗口失焦 / 断连自动恢复原声)
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8, alignItems: 'end' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5 }}>
            按住变声热键 (PTT)
            <input
              className="field-input mono"
              value={pttKey}
              disabled={hotkeysConnected}
              placeholder="F8"
              onChange={(e) => onPttKeyChange(e.target.value)}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5 }}>
            切换音色热键 (Next)
            <input
              className="field-input mono"
              value={nextKey}
              disabled={hotkeysConnected}
              placeholder="Ctrl+F9"
              onChange={(e) => onNextKeyChange(e.target.value)}
            />
          </label>
          {hotkeysConnected ? (
            <button type="button" className="btn btn-danger-soft" onClick={onDisconnectHotkeys}>
              <Power size={13} /> 停止监听
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={onConnectHotkeys}>
              <Power size={13} /> 启用全局热键
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
