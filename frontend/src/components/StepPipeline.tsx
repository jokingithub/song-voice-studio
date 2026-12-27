import React from 'react';
import { Check, Disc3, Layers, Mic2, Sliders, Sparkles } from 'lucide-react';
import type { WorkflowStepId } from '@/stores/projectStore';

interface StepPipelineProps {
  activeStep: WorkflowStepId;
  completedMax: number;
  onSelect: (step: WorkflowStepId) => void;
}

const STEPS: { id: WorkflowStepId; title: string; sub: string; icon: React.ReactNode }[] = [
  { id: 1, title: '导入原唱', sub: '音频校验与波形', icon: <Disc3 size={15} /> },
  { id: 2, title: '分离人声', sub: '人声伴奏提取', icon: <Layers size={15} /> },
  { id: 3, title: '选择音色', sub: '引擎与参数微调', icon: <Mic2 size={15} /> },
  { id: 4, title: '变换人声', sub: 'A/B 干声对比', icon: <Sparkles size={15} /> },
  { id: 5, title: '混音导出', sub: '母带合成导出', icon: <Sliders size={15} /> },
];

export const StepPipeline: React.FC<StepPipelineProps> = ({
  activeStep,
  completedMax,
  onSelect,
}) => {
  return (
    <div
      className="studio-panel"
      style={{
        padding: '10px 14px',
        display: 'grid',
        gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
        gap: 10,
      }}
    >
      {STEPS.map((step) => {
        const isActive = step.id === activeStep;
        const isDone = step.id < activeStep || step.id <= completedMax;
        return (
          <button
            key={step.id}
            onClick={() => onSelect(step.id)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 12px',
              borderRadius: 12,
              cursor: 'pointer',
              textAlign: 'left',
              border: isActive
                ? '1px solid var(--border-amber)'
                : '1px solid rgba(255,255,255,0.05)',
              background: isActive
                ? 'linear-gradient(135deg, rgba(245,166,35,0.16), rgba(245,166,35,0.04))'
                : 'rgba(255,255,255,0.02)',
              color: 'var(--text-primary)',
              transition: 'all 0.2s var(--ease-studio)',
            }}
          >
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: 9,
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
                background: isActive
                  ? 'var(--accent-amber)'
                  : isDone
                  ? 'rgba(52, 211, 153, 0.16)'
                  : 'rgba(255,255,255,0.05)',
                color: isActive
                  ? '#090b0f'
                  : isDone
                  ? 'var(--accent-emerald)'
                  : 'var(--text-secondary)',
              }}
            >
              {isDone && !isActive ? <Check size={15} /> : step.icon}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.2 }}>{step.title}</div>
              <div className="mono" style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                {step.sub}
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
};
