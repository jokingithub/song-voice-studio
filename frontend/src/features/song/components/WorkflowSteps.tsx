import React from 'react';
import { WORKFLOW_STEPS } from '../constants';
import type { StepId } from '../types';

export interface WorkflowStepsProps {
  step: StepId;
  completedMax: number;
  busyAction: string | null;
  activeJobId: string | null;
  jobMsg: string;
  jobProgress: number;
  onSelectStep: (step: StepId) => void;
  onCancelJob: () => void;
}

export const WorkflowSteps: React.FC<WorkflowStepsProps> = ({
  step,
  completedMax,
  busyAction,
  activeJobId,
  jobMsg,
  jobProgress,
  onSelectStep,
  onCancelJob,
}) => {
  return (
    <>
      <div className="sub-toolbar" style={{ height: 38, background: 'var(--bg-void)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {WORKFLOW_STEPS.map(([id, label]) => {
            const active = step === id;
            const done = id <= completedMax;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectStep(id)}
                style={{
                  height: 28,
                  padding: '0 10px',
                  border: 'none',
                  borderBottom: active ? '2px solid var(--accent-amber)' : '2px solid transparent',
                  background: 'transparent',
                  color: active ? 'var(--text-primary)' : done ? 'var(--accent-emerald)' : 'var(--text-secondary)',
                  fontSize: 12,
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span className="mono" style={{ fontSize: 11 }}>
                  {done && !active ? '✓' : `0${id}`}
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
        <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
          空格 播放 · ←/→ 5秒 · L 循环
        </span>
      </div>

      {busyAction && (
        <div
          style={{
            padding: '8px 16px',
            background: 'rgba(217, 155, 67, 0.1)',
            borderBottom: '1px solid rgba(217, 155, 67, 0.35)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span className="spin-ring" style={{ color: 'var(--accent-amber)' }} />
              {jobMsg}
              {activeJobId && (
                <button
                  type="button"
                  className="btn"
                  style={{ height: 23, fontSize: 11 }}
                  onClick={onCancelJob}
                >
                  取消任务
                </button>
              )}
            </span>
            <span className="mono" style={{ color: 'var(--accent-amber)' }}>
              {jobProgress}%
            </span>
          </div>
          <div className="hair-bar" style={{ height: 4 }}>
            <div
              className="hair-bar-fill"
              style={{ width: `${Math.max(8, jobProgress)}%`, background: 'var(--accent-amber)' }}
            />
          </div>
        </div>
      )}
    </>
  );
};
