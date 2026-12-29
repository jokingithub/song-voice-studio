import React, { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import {
  clearDubbingPromptHandoff,
  peekDubbingPromptHandoff,
  type DubbingPromptHandoff,
} from '@/utils/studioHandoff';
import { DubbingInspector } from '../components/DubbingInspector';
import { ReferenceCropModal } from '../components/ReferenceCropModal';
import { QUICK_INSTRUCTIONS } from '../constants';
import { useDubbing } from '../hooks/useDubbing';

export const TextDubbingPage: React.FC = () => {
  const dub = useDubbing();
  const [pendingPrompt, setPendingPrompt] = useState<DubbingPromptHandoff | null>(() =>
    peekDubbingPromptHandoff(),
  );

  useEffect(() => {
    const handoff = peekDubbingPromptHandoff();
    if (!handoff) return;
    setPendingPrompt(handoff);
    dub.setMode('zero_shot');
  }, [dub.setMode]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden', background: 'var(--bg-void)' }}>
      {/* Clean 40px Studio Sub-Toolbar */}
      <div className="sub-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>文本配音</span>
          <span style={{ color: 'var(--text-muted)' }}>/</span>
          <span className="mono" style={{ fontSize: 11, color: dub.caps?.available ? '#34d399' : 'var(--text-muted)' }}>
            {dub.caps?.available
              ? `● ${dub.caps.model_id} · ${(dub.caps.sample_rate ?? 24000) / 1000} kHz`
              : '检测模型中'}
          </span>
        </div>

        <div className="studio-well" style={{ display: 'inline-flex', padding: 3, gap: 3 }}>
          {(
            [
              ['zero_shot', '零样本克隆'],
              ['cross_lingual', '跨语种朗读'],
              ['instruct', '指令控制'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="btn"
              onClick={() => dub.setMode(id)}
              style={{
                height: 26,
                padding: '0 10px',
                fontSize: 12,
                border: 'none',
                background: dub.mode === id ? '#22252e' : 'transparent',
                color: dub.mode === id ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px' }}>
        {/* Left Editorial Script Canvas */}
        <section style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {pendingPrompt && (
            <div
              style={{
                padding: '9px 20px',
                borderBottom: '1px solid rgba(217,155,67,0.4)',
                background: 'rgba(217,155,67,0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
                fontSize: 12,
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <span style={{ fontWeight: 600, color: 'var(--accent-amber)' }}>
                  来自语音转写的参考原文预览{pendingPrompt.filename ? `（${pendingPrompt.filename}）` : ''}：
                </span>
                <span style={{ color: 'var(--text-primary)', marginLeft: 6 }}>{pendingPrompt.text}</span>
                {dub.promptText.trim() && (
                  <span style={{ color: 'var(--text-muted)', marginLeft: 8 }}>（当前已有手工编辑，确认后再替换）</span>
                )}
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 24, fontSize: 11.5 }}
                  onClick={() => {
                    dub.setMode('zero_shot');
                    dub.setPromptText(pendingPrompt.text);
                    clearDubbingPromptHandoff();
                    setPendingPrompt(null);
                  }}
                >
                  {dub.promptText.trim() ? '确认替换参考原文' : '填入参考原文'}
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 24, fontSize: 11.5 }}
                  onClick={() => {
                    clearDubbingPromptHandoff();
                    setPendingPrompt(null);
                  }}
                >
                  忽略
                </button>
              </div>
            </div>
          )}

          {dub.errorMsg && (
            <div
              style={{
                padding: '8px 20px',
                borderBottom: '1px solid rgba(251,113,133,0.3)',
                background: 'rgba(251,113,133,0.08)',
                color: '#fecdd3',
                fontSize: 12,
              }}
            >
              {dub.errorMsg}
            </div>
          )}

          {dub.mode === 'zero_shot' && (
            <div
              style={{
                padding: '10px 20px',
                borderBottom: '1px solid var(--border-subtle)',
                background: 'rgba(17,19,23,0.6)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <span style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>参考原文</span>
              <input
                value={dub.promptText}
                onChange={(e) => dub.setPromptText(e.target.value)}
                placeholder="填写右侧参考干声里实际说出的文字"
                style={{
                  flex: 1,
                  height: 30,
                  padding: '0 10px',
                  borderRadius: 6,
                  background: '#16191f',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: 12.5,
                }}
              />
            </div>
          )}

          {dub.mode === 'instruct' && (
            <div
              style={{
                padding: '10px 20px',
                borderBottom: '1px solid var(--border-subtle)',
                background: 'rgba(17,19,23,0.6)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>语气指令</span>
                <input
                  value={dub.instruction}
                  onChange={(e) => dub.setInstruction(e.target.value)}
                  placeholder="例如：用温柔沉稳的旁白腔缓慢朗读"
                  style={{
                    flex: 1,
                    height: 30,
                    padding: '0 10px',
                    borderRadius: 6,
                    background: '#16191f',
                    color: 'var(--text-primary)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 12.5,
                  }}
                />
              </div>
              <div style={{ display: 'flex', gap: 6, paddingLeft: 58, flexWrap: 'wrap' }}>
                {QUICK_INSTRUCTIONS.map(([tag, ins]) => (
                  <button
                    key={tag}
                    type="button"
                    className="btn"
                    style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                    onClick={() => dub.setInstruction(ins)}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '16px 24px 12px', minHeight: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>配音台词 · {dub.text.length} / 10000</span>
              <button
                type="button"
                className="btn"
                style={{ height: 22, fontSize: 11, padding: '0 8px' }}
                onClick={() => dub.setText('')}
              >
                清空
              </button>
            </div>
            <textarea
              maxLength={10000}
              value={dub.text}
              onChange={(e) => dub.setText(e.target.value)}
              placeholder="在此输入需要朗读或配音的文本内容..."
              style={{
                flex: 1,
                width: '100%',
                border: 'none',
                background: 'transparent',
                color: 'var(--text-primary)',
                fontFamily: 'inherit',
                fontSize: 15,
                lineHeight: 1.8,
                resize: 'none',
                outline: 'none',
              }}
            />
          </div>

          <div
            style={{
              padding: '12px 24px',
              borderTop: '1px solid var(--border-subtle)',
              background: '#111317',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              {dub.promptArtifact ? `参考音色：${dub.promptArtifact.filename} · ${dub.statusMsg}` : '请在右侧选择或上传参考干声'}
            </span>
            {dub.activeJobId ? (
              <button type="button" className="btn" onClick={dub.handleCancelJob}>
                取消合成 ({dub.progress}%)
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={dub.busy}
                onClick={() => void dub.handleSynthesize()}
              >
                <Play size={14} /> {dub.busy ? '正在提交…' : '合成配音'}
              </button>
            )}
          </div>
        </section>

        <DubbingInspector
          promptArtifact={dub.promptArtifact}
          vaultRefs={dub.vaultRefs}
          speed={dub.speed}
          seed={dub.seed}
          fp16={dub.fp16}
          textFrontend={dub.textFrontend}
          takes={dub.takes}
          playingId={dub.playingId}
          onUploadReference={(file) => void dub.handleUploadReference(file)}
          onClearReference={() => dub.setPromptArtifact(null)}
          onReuseVault={(item) => void dub.handleReuseVault(item)}
          onSpeedChange={dub.setSpeed}
          onSeedChange={dub.setSeed}
          onFp16Change={dub.setFp16}
          onTextFrontendChange={dub.setTextFrontend}
          onTogglePlayTake={dub.togglePlayTake}
        />
      </div>

      <ReferenceCropModal
        cropState={dub.cropState}
        onChange={dub.setCropState}
        onCancel={() => dub.setCropState(null)}
        onConfirm={(wav) => {
          dub.setCropState(null);
          void dub.handleUploadReference(wav);
        }}
      />
    </div>
  );
};
