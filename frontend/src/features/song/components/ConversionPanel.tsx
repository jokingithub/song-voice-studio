import React from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import type {
  Artifact,
  ConversionPreviewRequestPayload,
  ConversionRequestPayload,
  ModelItem,
  ReferenceVaultItem,
} from '@/types/api';
import type { ConversionFormState, SnippetLengthSec, SnippetState } from '../types';
import { pitchLabel } from '../utils/pitch';
import { PreviewPanel } from './PreviewPanel';
import { RvcControls } from './RvcControls';
import { SeedVcControls } from './SeedVcControls';

export interface ConversionPanelProps {
  form: ConversionFormState;
  conversionParams: ConversionRequestPayload;
  previewParams: ConversionPreviewRequestPayload;
  pitchEnabled: boolean;
  seedModels: ModelItem[];
  rvcModels: ModelItem[];
  selectedRvcModel?: ModelItem;
  rvcRuntimeOk: boolean;
  rvcBaseAssetsOk: boolean;
  rvcModelDir: string;
  referenceArtifact?: Artifact;
  projectReferences?: Artifact[];
  hasVocals: boolean;
  hasConvertedVocal: boolean;
  vaultRefs: ReferenceVaultItem[];
  snipLenSec: SnippetLengthSec;
  currentSnippet: SnippetState | null;
  snipPlaying: string;
  busy: boolean;
  onUpdateForm: (patch: Partial<ConversionFormState>) => void;
  onUploadRef: (file?: File) => void;
  onClearRef: () => void;
  onSelectProjectRef?: (art: Artifact) => void;
  onReuseVaultRef: (item: ReferenceVaultItem) => void;
  onOpenModelsPage: () => void;
  onOpenRvcImport: () => void;
  onSelectSnipLen: (len: SnippetLengthSec) => void;
  onPlaySnippet: (artifactId: string) => void;
  onGeneratePreview: () => void;
  onRunFullConversion: () => void;
  onNextStep: () => void;
  comparisonSlot?: React.ReactNode;
}

export const ConversionPanel: React.FC<ConversionPanelProps> = ({
  form,
  conversionParams,
  previewParams,
  pitchEnabled,
  seedModels,
  rvcModels,
  selectedRvcModel,
  rvcRuntimeOk,
  rvcBaseAssetsOk,
  rvcModelDir,
  referenceArtifact,
  projectReferences,
  hasVocals,
  hasConvertedVocal,
  vaultRefs,
  snipLenSec,
  currentSnippet,
  snipPlaying,
  busy,
  onUpdateForm,
  onUploadRef,
  onClearRef,
  onSelectProjectRef,
  onReuseVaultRef,
  onOpenModelsPage,
  onOpenRvcImport,
  onSelectSnipLen,
  onPlaySnippet,
  onGeneratePreview,
  onRunFullConversion,
  onNextStep,
  comparisonSlot,
}) => {
  const canConvert =
    hasVocals &&
    (form.engine === 'seedvc' ? Boolean(referenceArtifact) : Boolean(form.rvcModel)) &&
    !busy;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
            {form.engine === 'rvc' ? 'RVC 目标音色与参数' : 'Seed-VC 目标参考音色与参数'}
          </h2>
          <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
            {form.engine === 'rvc'
              ? '选择本地 .pth 音色模型 → 调整 F0、索引和保护参数 → 先试听片段再执行整首变换'
              : '上传或一键复用音色库参考干声 → 点击上方时间轴选段试听 → 满意后执行整首变换'}
          </p>
        </div>

        <div className="seg" aria-label="变声引擎">
          {(
            [
              ['seedvc', 'Seed-VC'],
              ['rvc', 'RVC'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`seg-item ${form.engine === id ? 'active' : ''}`}
              onClick={() => onUpdateForm({ engine: id })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {form.engine === 'rvc' ? (
        <RvcControls
          form={form}
          rvcModels={rvcModels}
          selectedRvcModel={selectedRvcModel}
          rvcRuntimeOk={rvcRuntimeOk}
          rvcBaseAssetsOk={rvcBaseAssetsOk}
          rvcModelDir={rvcModelDir}
          onUpdateForm={onUpdateForm}
          onOpenModelsPage={onOpenModelsPage}
          onOpenImportModal={onOpenRvcImport}
        />
      ) : (
        <SeedVcControls
          form={form}
          seedModels={seedModels}
          referenceArtifact={referenceArtifact}
          projectReferences={projectReferences}
          vaultRefs={vaultRefs}
          pitchEnabled={pitchEnabled}
          autoF0Active={conversionParams.auto_f0_adjust}
          onUpdateForm={onUpdateForm}
          onUploadRef={onUploadRef}
          onClearRef={onClearRef}
          onSelectProjectRef={onSelectProjectRef}
          onReuseVaultRef={onReuseVaultRef}
        />
      )}

      {pitchEnabled && (
        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          人声 {pitchLabel(conversionParams.pitch_shift)} · 伴奏{' '}
          {pitchLabel(previewParams.instrumental_pitch_shift ?? 0)}
          {conversionParams.auto_f0_adjust && ' · 自动音高会叠加额外变调，建议合唱时关闭'}
          {conversionParams.length_adjust !== 1 && ' · 语速缩放设为 1.0 可保持与伴奏同步'}
        </div>
      )}

      <PreviewPanel
        startMs={previewParams.segment_start_ms}
        endMs={previewParams.segment_end_ms}
        snipLenSec={snipLenSec}
        currentSnippet={currentSnippet}
        snipPlaying={snipPlaying}
        canPreview={canConvert}
        onSelectLength={onSelectSnipLen}
        onPlaySnippet={onPlaySnippet}
        onGeneratePreview={onGeneratePreview}
      />

      {comparisonSlot}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
        {hasConvertedVocal ? (
          <>
            <button type="button" className="btn" disabled={busy} onClick={onRunFullConversion}>
              <RefreshCw size={13} /> 重新变换整首
            </button>
            <button type="button" className="btn btn-primary" onClick={onNextStep}>
              继续对比试听 <ArrowRight size={13} />
            </button>
          </>
        ) : (
          <>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {!hasVocals
                ? '请先完成第 02 步人声分离'
                : form.engine === 'seedvc' && !referenceArtifact
                  ? '请先上传或复用参考样本'
                  : form.engine === 'rvc' && !form.rvcModel
                    ? '请先放入并选择 RVC .pth 音色模型'
                    : '点击开始整首 GPU 人声变换'}
            </span>
            <button type="button" className="btn btn-accent" disabled={!canConvert} onClick={onRunFullConversion}>
              变换整首人声
            </button>
          </>
        )}
      </div>
    </div>
  );
};
