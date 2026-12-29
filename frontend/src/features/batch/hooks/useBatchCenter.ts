import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useReferenceVault } from '@/hooks/useReferenceVault';
import { backingShift } from '@/features/song/utils/pitch';
import type {
  Batch,
  BatchItemInput,
  ConversionSettings,
  MixSettings,
  ModelItem,
  Preset,
  ReferenceVaultItem,
} from '@/types/api';
import { batchApi } from '../api';
import type { BatchPipelineConfig, QueuedAudioFile } from '../types';

const INITIAL_CONFIG: BatchPipelineConfig = {
  sepModelId: 'bs-roformer',
  sepPreset: 'vocal_quality',
  sepDereverb: false,
  sepDenoise: false,
  enableConversion: true,
  engine: 'rvc',
  rvcModelId: '',
  rvcF0Method: 'rmvpe',
  rvcUseIndex: true,
  rvcIndexRate: 0.5,
  rvcProtect: 0.33,
  seedModelId: 'seedvc-base-f0',
  seedSteps: 30,
  seedCfgRate: 0.7,
  seedAutoF0: false,
  pitchShift: 0,
  enableMix: true,
  mixPreset: 'natural',
  vocalGainDb: 0,
  instrumentalGainDb: 0,
  autoLoudness: true,
  musicDucking: true,
  outFormat: 'wav',
  outSampleRate: 44100,
};

function isBatchActive(batch: Batch): boolean {
  return batch.status === 'queued' || batch.status === 'running';
}

export function useBatchCenter() {
  const { items: vaultRefs } = useReferenceVault({ limitProjects: 25 });

  const [models, setModels] = useState<ModelItem[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(true);

  const [queuedFiles, setQueuedFiles] = useState<QueuedAudioFile[]>([]);
  const [config, setConfig] = useState<BatchPipelineConfig>(INITIAL_CONFIG);
  const [seedRefFile, setSeedRefFile] = useState<File | null>(null);
  const [seedRefVaultId, setSeedRefVaultId] = useState<string>('');

  const [submitting, setSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState('');
  const [busyBatchAction, setBusyBatchAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  const mountedRef = useRef(true);

  const uvrModels = useMemo(() => models.filter((m) => m.engine === 'uvr5'), [models]);
  const rvcModels = useMemo(
    () => models.filter((m) => m.engine === 'rvc' && m.id !== 'rvc-base-assets'),
    [models],
  );
  const seedModels = useMemo(
    () => models.filter((m) => m.engine === 'seedvc' && m.id !== 'seedvc-realtime'),
    [models],
  );

  const updateConfig = useCallback((patch: Partial<BatchPipelineConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const loadBatches = useCallback(async () => {
    setLoadingBatches(true);
    try {
      const res = await batchApi.listBatches();
      if (mountedRef.current) setBatches(res.items ?? []);
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err instanceof Error ? err.message : '读取批量任务列表失败');
      }
    } finally {
      if (mountedRef.current) setLoadingBatches(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadBatches();
    void batchApi.listModels().then((list) => {
      if (!mountedRef.current || !list) return;
      setModels(list);
      const uvr = list.filter((m) => m.engine === 'uvr5');
      const rvc = list.filter((m) => m.engine === 'rvc' && m.id !== 'rvc-base-assets');
      const seed = list.filter((m) => m.engine === 'seedvc' && m.id !== 'seedvc-realtime');
      setConfig((prev) => ({
        ...prev,
        sepModelId: uvr[0]?.id ?? prev.sepModelId,
        rvcModelId: prev.rvcModelId || rvc[0]?.id || '',
        seedModelId: seed.some((m) => m.id === 'seedvc-base-f0')
          ? 'seedvc-base-f0'
          : seed[0]?.id ?? prev.seedModelId,
        engine: rvc.length > 0 ? prev.engine : 'seedvc',
      }));
    });
    void batchApi
      .listPresets()
      .then((res) => {
        if (mountedRef.current) setPresets(res.items ?? []);
      })
      .catch(() => {});

    return () => {
      mountedRef.current = false;
    };
  }, [loadBatches]);

  // Poll active batches until all reach terminal status
  const activeBatchIdsKey = useMemo(
    () =>
      batches
        .filter(isBatchActive)
        .map((b) => b.id)
        .join(','),
    [batches],
  );

  useEffect(() => {
    if (!activeBatchIdsKey) return;
    const ids = activeBatchIdsKey.split(',').filter(Boolean);
    let stopped = false;

    const pollOnce = async () => {
      const results = await Promise.allSettled(ids.map((id) => batchApi.getBatch(id)));
      if (stopped || !mountedRef.current) return;
      const updatedMap = new Map<string, Batch>();
      for (const res of results) {
        if (res.status === 'fulfilled') {
          updatedMap.set(res.value.id, res.value);
        }
      }
      if (updatedMap.size > 0) {
        setBatches((prev) => prev.map((b) => updatedMap.get(b.id) ?? b));
      }
    };

    const timer = window.setInterval(() => {
      void pollOnce();
    }, 1200);

    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [activeBatchIdsKey]);

  const addFiles = useCallback((files: FileList | File[]) => {
    if (submitting) return;
    const incoming = Array.from(files);
    if (incoming.length === 0) return;
    setErrorMsg('');
    setQueuedFiles((prev) => {
      const remainingSlots = Math.max(0, 100 - prev.length);
      if (remainingSlots === 0) {
        setErrorMsg('单批次最多支持 100 首音频');
        return prev;
      }
      const slice = incoming.slice(0, remainingSlots);
      if (incoming.length > remainingSlots) {
        setNoticeMsg(`已截取前 ${remainingSlots} 首文件（单批次上限 100 首）`);
      }
      return [
        ...prev,
        ...slice.map((file) => ({
          id: `qf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          file,
        })),
      ];
    });
  }, [submitting]);

  const removeFile = useCallback((id: string) => {
    if (submitting) return;
    setQueuedFiles((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (!next.some((item) => item.uploadError)) {
        setErrorMsg('');
      }
      return next;
    });
  }, [submitting]);

  const clearFiles = useCallback(() => {
    if (submitting) return;
    setQueuedFiles([]);
    setErrorMsg('');
  }, [submitting]);

  const patchQueuedFile = useCallback((id: string, patch: Partial<QueuedAudioFile>) => {
    setQueuedFiles((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }, []);

  const applyPreset = useCallback(
    (preset: Preset) => {
      const c = preset.conversion;
      const m = preset.mix;
      setConfig((prev) => ({
        ...prev,
        enableConversion: true,
        engine: c.engine,
        rvcModelId: c.engine === 'rvc' && c.voice_model_id ? c.voice_model_id : prev.rvcModelId,
        rvcF0Method: (c.f0_method as BatchPipelineConfig['rvcF0Method']) ?? prev.rvcF0Method,
        rvcUseIndex: c.use_index ?? prev.rvcUseIndex,
        rvcIndexRate: typeof c.index_rate === 'number' ? c.index_rate : prev.rvcIndexRate,
        rvcProtect: typeof c.protect === 'number' ? c.protect : prev.rvcProtect,
        seedModelId: c.engine === 'seedvc' && c.voice_model_id ? c.voice_model_id : prev.seedModelId,
        seedSteps: typeof c.diffusion_steps === 'number' ? c.diffusion_steps : prev.seedSteps,
        seedCfgRate: typeof c.inference_cfg_rate === 'number' ? c.inference_cfg_rate : prev.seedCfgRate,
        seedAutoF0: typeof c.auto_f0_adjust === 'boolean' ? c.auto_f0_adjust : prev.seedAutoF0,
        pitchShift: typeof c.pitch_shift === 'number' ? c.pitch_shift : prev.pitchShift,
        ...(m && Object.keys(m).length > 0
          ? {
              enableMix: true,
              mixPreset: m.preset ?? prev.mixPreset,
              vocalGainDb: typeof m.vocal_gain_db === 'number' ? m.vocal_gain_db : prev.vocalGainDb,
              instrumentalGainDb:
                typeof m.instrumental_gain_db === 'number' ? m.instrumental_gain_db : prev.instrumentalGainDb,
              autoLoudness: typeof m.auto_loudness === 'boolean' ? m.auto_loudness : prev.autoLoudness,
              musicDucking: typeof m.music_ducking === 'boolean' ? m.music_ducking : prev.musicDucking,
              outFormat: m.format ?? prev.outFormat,
              outSampleRate: m.sample_rate ?? prev.outSampleRate,
            }
          : {}),
      }));
      if (c.engine === 'rvc' && c.voice_model_id && !rvcModels.some((x) => x.id === c.voice_model_id)) {
        setNoticeMsg(`已载入预设「${preset.name}」，但其 RVC 模型「${c.voice_model_id}」缺失，请重新指定。`);
      } else if (c.engine === 'seedvc') {
        setNoticeMsg(`已载入预设「${preset.name}」，请确认下方已选择 Seed-VC 参考干声。`);
      } else {
        setNoticeMsg(`已载入全局预设「${preset.name}」`);
      }
    },
    [rvcModels],
  );

  const resolveSeedReferenceFile = useCallback(async (): Promise<File | null> => {
    if (seedRefFile) return seedRefFile;
    if (!seedRefVaultId) return null;
    const item: ReferenceVaultItem | undefined = vaultRefs.find((v) => v.artifact_id === seedRefVaultId);
    if (!item) return null;
    const res = await fetch(item.download_url);
    if (!res.ok) throw new Error(`下载参考音色失败 (HTTP ${res.status})`);
    const blob = await res.blob();
    return new File([blob], item.filename, { type: blob.type || 'audio/wav' });
  }, [seedRefFile, seedRefVaultId, vaultRefs]);

  const currentSeedRefKey = useMemo(() => {
    if (seedRefFile) {
      return `file:${seedRefFile.name}:${seedRefFile.size}:${seedRefFile.lastModified}`;
    }
    if (seedRefVaultId) {
      return `vault:${seedRefVaultId}`;
    }
    return '';
  }, [seedRefFile, seedRefVaultId]);

  const submitBatch = useCallback(async () => {
    if (submitting) return;
    if (queuedFiles.length === 0) {
      setErrorMsg('请先添加至少 1 首需要批量处理的音频文件');
      return;
    }
    if (config.enableConversion && config.engine === 'rvc' && !config.rvcModelId) {
      setErrorMsg('已启用 RVC 变声，请先选择 RVC 音色模型');
      return;
    }
    if (config.enableConversion && config.engine === 'seedvc' && !seedRefFile && !seedRefVaultId) {
      setErrorMsg('已启用 Seed-VC 变声，请上传或从音色库选择一段参考干声');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    setNoticeMsg('');
    setQueuedFiles((prev) => prev.map((item) => (item.uploadError ? { ...item, uploadError: undefined } : item)));

    const itemsSnapshot = queuedFiles.map((item) => ({
      ...item,
      prepared: item.prepared ? { ...item.prepared } : undefined,
    }));

    try {
      let resolvedRefFile: File | null = null;
      const needsSeedRef = config.enableConversion && config.engine === 'seedvc';
      const anyNeedsRefUpload =
        needsSeedRef &&
        itemsSnapshot.some(
          (item) =>
            !item.prepared?.referenceArtifactId || item.prepared.referenceKey !== currentSeedRefKey,
        );

      if (anyNeedsRefUpload) {
        setSubmitStatus('正在准备 Seed-VC 参考干声…');
        resolvedRefFile = await resolveSeedReferenceFile();
        if (!resolvedRefFile) throw new Error('未能读取 Seed-VC 参考干声');
      }

      const selectedRvc = rvcModels.find((m) => m.id === config.rvcModelId);
      const useIndex = Boolean(config.rvcUseIndex && selectedRvc?.index_model_id);
      const seedPitchEnabled = config.seedModelId === 'seedvc-base-f0';

      const batchItems: BatchItemInput[] = [];
      let readyCount = itemsSnapshot.filter((item) => Boolean(item.prepared?.sourceArtifactId)).length;

      for (let i = 0; i < itemsSnapshot.length; i++) {
        if (!mountedRef.current) return;
        const item = itemsSnapshot[i];
        const baseName = item.file.name.replace(/\.[^.]+$/, '') || `批量歌曲_${i + 1}`;
        let prepared = item.prepared ? { ...item.prepared } : undefined;

        try {
          if (!prepared?.projectId) {
            setSubmitStatus(`正在创建项目 (${i + 1} / ${itemsSnapshot.length})：${item.file.name}`);
            const project = await batchApi.createSongProject(baseName);
            prepared = { projectId: project.id };
            item.prepared = prepared;
            patchQueuedFile(item.id, { prepared: { ...prepared }, uploadError: undefined });
          }

          if (!prepared.sourceArtifactId) {
            setSubmitStatus(`正在上传原唱 (${i + 1} / ${itemsSnapshot.length})：${item.file.name}`);
            const sourceArt = await batchApi.uploadSource(prepared.projectId, item.file);
            prepared = { ...prepared, sourceArtifactId: sourceArt.id };
            item.prepared = prepared;
            readyCount += 1;
            patchQueuedFile(item.id, { prepared: { ...prepared }, uploadError: undefined });
          } else {
            setSubmitStatus(`已复用原唱 (${i + 1} / ${itemsSnapshot.length})：${item.file.name}`);
          }

          let conversion: ConversionSettings | undefined;
          if (config.enableConversion) {
            if (config.engine === 'rvc') {
              conversion = {
                engine: 'rvc',
                voice_model_id: config.rvcModelId,
                f0_method: config.rvcF0Method,
                pitch_shift: config.pitchShift,
                use_index: useIndex,
                index_model_id: useIndex ? selectedRvc?.index_model_id ?? null : null,
                index_rate: useIndex ? config.rvcIndexRate : 0,
                protect: config.rvcProtect,
              };
            } else {
              let refArtifactId =
                prepared.referenceArtifactId && prepared.referenceKey === currentSeedRefKey
                  ? prepared.referenceArtifactId
                  : undefined;

              if (!refArtifactId) {
                setSubmitStatus(`正在上传参考干声 (${i + 1} / ${itemsSnapshot.length})：${item.file.name}`);
                const refArt = await batchApi.uploadReference(prepared.projectId, resolvedRefFile!);
                refArtifactId = refArt.id;
                prepared = {
                  ...prepared,
                  referenceArtifactId: refArt.id,
                  referenceKey: currentSeedRefKey,
                };
                item.prepared = prepared;
                patchQueuedFile(item.id, { prepared: { ...prepared }, uploadError: undefined });
              }

              conversion = {
                engine: 'seedvc',
                voice_model_id: config.seedModelId,
                reference_artifact_id: refArtifactId,
                pitch_shift: seedPitchEnabled ? config.pitchShift : 0,
                f0_condition: seedPitchEnabled,
                auto_f0_adjust: seedPitchEnabled && config.seedAutoF0,
                diffusion_steps: config.seedSteps,
                inference_cfg_rate: config.seedCfgRate,
                length_adjust: 1.0,
              };
            }
          }

          let mix: MixSettings | undefined;
          if (config.enableMix) {
            const activePitch = config.enableConversion ? conversion?.pitch_shift ?? 0 : 0;
            mix = {
              preset: config.mixPreset,
              instrumental_pitch_shift: backingShift(activePitch),
              vocal_gain_db: config.vocalGainDb,
              instrumental_gain_db: config.instrumentalGainDb,
              auto_loudness: config.autoLoudness,
              music_ducking: config.musicDucking,
              format: config.outFormat,
              sample_rate: config.outSampleRate,
            };
          }

          if (!prepared.sourceArtifactId) {
            throw new Error('原唱上传结果缺少音频 ID，请重试上传');
          }
          batchItems.push({
            project_id: prepared.projectId,
            source_artifact_id: prepared.sourceArtifactId,
            separation: {
              model_id: config.sepModelId,
              preset: config.sepPreset,
              denoise: config.sepDenoise,
              dereverb: config.sepDereverb,
            },
            ...(conversion ? { conversion } : {}),
            ...(mix ? { mix } : {}),
          });
        } catch (itemErr) {
          const reason = itemErr instanceof Error ? itemErr.message : '上传失败';
          if (mountedRef.current) {
            patchQueuedFile(item.id, {
              ...(prepared ? { prepared: { ...prepared } } : {}),
              uploadError: reason,
            });
            setErrorMsg(
              `第 ${i + 1} 首「${item.file.name}」准备失败：${reason}` +
                (readyCount > 0
                  ? `。已上传的 ${readyCount} 首项目与原唱已保留，重试或移除失败项后将直接复用，不会重复创建。`
                  : ''),
            );
          }
          return;
        }
      }

      if (!mountedRef.current) return;
      setSubmitStatus('正在提交批量处理队列…');
      const created = await batchApi.createBatch({ items: batchItems });
      if (!mountedRef.current) return;
      setBatches((prev) => [created, ...prev.filter((b) => b.id !== created.id)]);
      setQueuedFiles([]);
      setNoticeMsg(`已提交批量任务（共 ${created.items.length} 首）`);
    } catch (err) {
      if (mountedRef.current) {
        const msg = err instanceof Error ? err.message : '提交批量任务失败';
        const preparedCount = itemsSnapshot.filter((x) => Boolean(x.prepared?.sourceArtifactId)).length;
        setErrorMsg(
          preparedCount > 0
            ? `${msg}（已上传的 ${preparedCount} 首项目与原唱已保留，再次提交将直接复用）`
            : msg,
        );
      }
    } finally {
      if (mountedRef.current) {
        setSubmitting(false);
        setSubmitStatus('');
      }
    }
  }, [
    config,
    currentSeedRefKey,
    patchQueuedFile,
    queuedFiles,
    resolveSeedReferenceFile,
    rvcModels,
    seedRefFile,
    seedRefVaultId,
    submitting,
  ]);

  const replaceBatch = useCallback((updated: Batch) => {
    setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
  }, []);

  const handleCancelBatch = useCallback(
    async (batchId: string) => {
      setBusyBatchAction(`cancel:${batchId}`);
      setErrorMsg('');
      try {
        const updated = await batchApi.cancelBatch(batchId);
        replaceBatch(updated);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '取消批量任务失败');
      } finally {
        setBusyBatchAction(null);
      }
    },
    [replaceBatch],
  );

  const handleCancelItem = useCallback(
    async (batchId: string, itemId: string) => {
      setBusyBatchAction(`cancel:${itemId}`);
      setErrorMsg('');
      try {
        const updated = await batchApi.cancelBatchItem(batchId, itemId);
        replaceBatch(updated);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '取消单项任务失败');
      } finally {
        setBusyBatchAction(null);
      }
    },
    [replaceBatch],
  );

  const handleRetryItem = useCallback(
    async (batchId: string, itemId: string) => {
      setBusyBatchAction(`retry:${itemId}`);
      setErrorMsg('');
      try {
        const updated = await batchApi.retryBatchItem(batchId, itemId);
        replaceBatch(updated);
        setNoticeMsg('已重新排队失败项，保留有效上游产物');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '重试失败项失败');
      } finally {
        setBusyBatchAction(null);
      }
    },
    [replaceBatch],
  );

  return {
    uvrModels,
    rvcModels,
    seedModels,
    vaultRefs,
    presets,
    batches,
    loadingBatches,
    queuedFiles,
    config,
    updateConfig,
    seedRefFile,
    setSeedRefFile,
    seedRefVaultId,
    setSeedRefVaultId,
    submitting,
    submitStatus,
    busyBatchAction,
    errorMsg,
    noticeMsg,
    addFiles,
    removeFile,
    clearFiles,
    applyPreset,
    submitBatch,
    loadBatches,
    handleCancelBatch,
    handleCancelItem,
    handleRetryItem,
  };
}
