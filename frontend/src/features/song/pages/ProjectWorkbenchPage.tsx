import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useJobPoller } from '@/hooks/useJobPoller';
import { useReferenceVault } from '@/hooks/useReferenceVault';
import { ModelImportModal } from '@/components/ui/ModelImportModal';
import { useSettingsStore } from '@/stores/settingsStore';
import type { ConversionRequestPayload } from '@/types/api';
import { ComparisonPanel } from '../components/ComparisonPanel';
import { ConversionPanel } from '../components/ConversionPanel';
import { ImportPanel } from '../components/ImportPanel';
import { MasterMeter } from '../components/MasterMeter';
import { MixingPanel } from '../components/MixingPanel';
import { PlaybackBar } from '../components/PlaybackBar';
import { ProjectHeader } from '../components/ProjectHeader';
import { SeparationPanel } from '../components/SeparationPanel';
import { TrackTimeline } from '../components/TrackTimeline';
import { WorkflowSteps } from '../components/WorkflowSteps';
import { useConversion } from '../hooks/useConversion';
import { useMixing } from '../hooks/useMixing';
import { useMultitrackBindings, useMultitrackPlayer } from '../hooks/useMultitrackPlayer';
import { usePreview } from '../hooks/usePreview';
import { useSeparation } from '../hooks/useSeparation';
import { useSongProject } from '../hooks/useSongProject';
import type { ActiveLane, TrackKey } from '../types';
import { pitchLabel, resolveBackingPitch } from '../utils/pitch';

export const ProjectWorkbenchPage: React.FC = () => {
  const { projectId: routeProjectId } = useParams<{ projectId?: string }>();
  const navigate = useNavigate();
  const { storagePaths, runtime } = useSettingsStore();
  const { activeJobId, pollJob, abortPolling, cancelActiveJob } = useJobPoller();
  const { items: vaultRefs } = useReferenceVault({ limitProjects: 25 });
  const [showRvcImport, setShowRvcImport] = useState(false);

  const player = useMultitrackPlayer();

  // Stable refs for callbacks provided by downstream hooks (breaks cyclic hook order cleanly)
  const stopSnipRef = useRef<() => void>(() => {});
  const resetSnippetRef = useRef<() => void>(() => {});
  const setSnipStartSecRef = useRef<(sec: number) => void>(() => {});
  const restoreConversionRef = useRef<(settings?: Partial<ConversionRequestPayload>) => void>(() => {});
  const defaultModelsRef = useRef<(defaults: { sepModel?: string; seedModel?: string; rvcModelIds?: string[] }) => void>(
    () => {},
  );

  const stopSnipProxy = useCallback(() => stopSnipRef.current(), []);
  const resetSnippetProxy = useCallback(() => resetSnippetRef.current(), []);
  const setSnipStartSecProxy = useCallback((sec: number) => setSnipStartSecRef.current(sec), []);
  const restoreConversionProxy = useCallback(
    (settings?: Partial<ConversionRequestPayload>) => restoreConversionRef.current(settings),
    [],
  );
  const defaultModelsProxy = useCallback(
    (defaults: { sepModel?: string; seedModel?: string; rvcModelIds?: string[] }) => defaultModelsRef.current(defaults),
    [],
  );

  const song = useSongProject({
    routeProjectId,
    abortPolling,
    stopPlayback: player.stopPlayback,
    stopSnip: stopSnipProxy,
    resetSnippet: resetSnippetProxy,
    clearBuffers: player.clearBuffers,
    removeBuffers: player.removeBuffers,
    setPlayProgress: player.setPlayProgress,
    setMatchedGain: player.setMatchedGain,
    setSnipStartSec: setSnipStartSecProxy,
    decodeArtifactToTrack: player.decodeArtifactToTrack,
    onRestoreConversion: restoreConversionProxy,
    onDefaultModelsLoaded: defaultModelsProxy,
  });

  const uvrModels = useMemo(() => song.models.filter((m) => m.engine === 'uvr5'), [song.models]);
  const seedModels = useMemo(
    () => song.models.filter((m) => m.engine === 'seedvc' && m.id !== 'seedvc-realtime'),
    [song.models],
  );
  const rvcModels = useMemo(
    () => song.models.filter((m) => m.engine === 'rvc' && m.id !== 'rvc-base-assets'),
    [song.models],
  );

  const separation = useSeparation({
    projectId: song.project?.id,
    hasSource: Boolean(song.artifacts.source),
    stopPlayback: player.stopPlayback,
    resetRenderedTracks: song.resetRenderedTracks,
    decodeArtifactToTrack: player.decodeArtifactToTrack,
    pollJob,
    setArtifacts: song.setArtifacts,
    setTracks: song.setTracks,
    setCompletedMax: song.setCompletedMax,
    setStep: song.setStep,
    setBusyAction: song.setBusyAction,
    setJobProgress: song.setJobProgress,
    setJobMsg: song.setJobMsg,
    setErrorMsg: song.setErrorMsg,
  });

  const conversion = useConversion({
    projectId: song.project?.id,
    artifacts: song.artifacts,
    rvcModels,
    ensureProject: song.ensureProject,
    stopPlayback: player.stopPlayback,
    stopSnip: stopSnipProxy,
    removeBuffers: player.removeBuffers,
    decodeArtifactToTrack: player.decodeArtifactToTrack,
    pollJob,
    setArtifacts: song.setArtifacts,
    setBackingOverride: song.setBackingOverride,
    setMatchedGain: player.setMatchedGain,
    setCompletedMax: song.setCompletedMax,
    applyAbPreset: song.applyAbPreset,
    setStep: song.setStep,
    setBusyAction: song.setBusyAction,
    setJobProgress: song.setJobProgress,
    setJobMsg: song.setJobMsg,
    setErrorMsg: song.setErrorMsg,
  });

  const rendered = song.artifacts.converted_vocal?.conversion;
  const renderedPitch = rendered?.pitch_shift ?? 0;
  const backingPitch = resolveBackingPitch(Boolean(song.artifacts.converted_vocal), renderedPitch, song.backingOverride);
  const monitorPitch = song.step >= 4 ? backingPitch : 0;

  const maxMs = song.artifacts.vocals?.duration_ms || Math.round(song.durationSec * 1000);

  const preview = usePreview({
    projectId: song.project?.id,
    conversionParams: conversion.conversionParams,
    hasVocals: Boolean(song.artifacts.vocals),
    hasReference: Boolean(song.artifacts.reference),
    hasRvcModel: Boolean(conversion.form.rvcModel),
    maxMs,
    backingId: song.artifacts.instrumental?.id,
    step: song.step,
    masterVol: player.masterVol,
    stopMultitrack: player.stopPlayback,
    pollJob,
    setBusyAction: song.setBusyAction,
    setJobProgress: song.setJobProgress,
    setJobMsg: song.setJobMsg,
    setErrorMsg: song.setErrorMsg,
  });

  // Wire stable callback refs
  stopSnipRef.current = preview.stopSnip;
  resetSnippetRef.current = preview.resetSnippet;
  setSnipStartSecRef.current = preview.setSnipStartSec;
  restoreConversionRef.current = conversion.restoreFromConversion;
  defaultModelsRef.current = ({ sepModel, seedModel, rvcModelIds }) => {
    if (sepModel) separation.updateForm({ modelId: sepModel });
    conversion.applyDefaultModels({ seedModel, rvcModelIds });
  };

  // Sync backing instrumental buffer whenever instrumental artifact or monitorPitch changes
  useEffect(() => {
    return song.syncBackingTrack(monitorPitch);
  }, [song.syncBackingTrack, monitorPitch, song.artifacts.converted_vocal?.id]);

  const mixing = useMixing({
    projectId: song.project?.id,
    artifacts: song.artifacts,
    backingPitch,
    stopPlayback: player.stopPlayback,
    decodeArtifactToTrack: player.decodeArtifactToTrack,
    pollJob,
    applyAbPreset: song.applyAbPreset,
    setArtifacts: song.setArtifacts,
    setTracks: song.setTracks,
    setCompletedMax: song.setCompletedMax,
    setBusyAction: song.setBusyAction,
    setJobProgress: song.setJobProgress,
    setJobMsg: song.setJobMsg,
    setErrorMsg: song.setErrorMsg,
  });
  const { matchOriginal } = mixing;

  const activeLanes = useMemo<ActiveLane[]>(() => {
    const list: ActiveLane[] = [];
    if (song.artifacts.source) {
      list.push({ key: 'source', title: '原唱母带', meta: song.artifacts.source.filename, color: '#d4d4dc' });
    }
    if (song.artifacts.vocals) {
      list.push({ key: 'vocals', title: '人声干声', meta: separation.form.modelId, color: '#61aed6' });
    }
    if (song.artifacts.instrumental) {
      list.push({
        key: 'inst',
        title: '纯净伴奏',
        meta: song.backingLoading ? '准备伴奏中…' : pitchLabel(monitorPitch),
        color: '#9589c4',
      });
    }
    if (song.artifacts.converted_vocal) {
      const engine = (rendered?.engine ?? conversion.form.engine) === 'rvc' ? 'RVC' : 'Seed-VC';
      list.push({
        key: 'converted',
        title: '变声人声',
        meta: `${engine} · ${pitchLabel(renderedPitch)}`,
        color: '#d99b43',
      });
    }
    if (song.artifacts.mix) {
      list.push({ key: 'mix', title: '混音成品', meta: song.artifacts.mix.filename, color: '#4ade80' });
    }
    return list;
  }, [
    song.artifacts,
    separation.form.modelId,
    song.backingLoading,
    monitorPitch,
    rendered?.engine,
    conversion.form.engine,
    renderedPitch,
  ]);

  const liveMixingSettings = useMemo(
    () => ({
      step: song.step,
      activeLanes,
      tracks: song.tracks,
      vocalDb: mixing.form.vocalDb,
      instDb: mixing.form.instDb,
      liveOptimize: mixing.form.liveOptimize,
      musicDucking: mixing.form.musicDucking,
      duckingDb: mixing.form.duckingDb,
      clarity: mixing.form.clarity,
      naturalness: mixing.form.naturalness,
      matchOriginal,
      matchedGain: player.matchedGain,
    }),
    [
      song.step,
      activeLanes,
      song.tracks,
      mixing.form.vocalDb,
      mixing.form.instDb,
      mixing.form.liveOptimize,
      mixing.form.musicDucking,
      mixing.form.duckingDb,
      mixing.form.clarity,
      mixing.form.naturalness,
      matchOriginal,
      player.matchedGain,
    ],
  );

  useMultitrackBindings(player, {
    durationSec: song.durationSec,
    backingLoading: song.backingLoading,
    liveMixingSettings,
    onBeforePlay: preview.stopSnip,
    onDurationDetected: (d) => song.setDurationSec((cur) => (cur > 0 ? cur : d)),
    onError: song.setErrorMsg,
  });

  const rvcBaseAsset = song.catalogModels.find((m) => m.id === 'rvc-base-assets') ?? null;
  const rvcRuntimeOk = rvcBaseAsset
    ? rvcBaseAsset.runtime_available !== false
    : Boolean(runtime.capabilities?.rvc_conversion);
  const rvcBaseAssetsOk = rvcBaseAsset ? rvcBaseAsset.status === 'ready' : true;
  const rvcModelDir = `${storagePaths?.model_root || runtime.model_root || 'models/downloads'}\\rvc`;

  const anySolo = activeLanes.some((l) => song.tracks[l.key]?.solo);
  const audibleNames = activeLanes
    .filter((l) => (anySolo ? song.tracks[l.key]?.solo : !song.tracks[l.key]?.mute))
    .map((l) => l.title);

  const snippetBand =
    song.step === 3 && song.durationSec > 0
      ? {
          startRatio: preview.previewParams.segment_start_ms / (1000 * song.durationSec),
          endRatio: preview.previewParams.segment_end_ms / (1000 * song.durationSec),
          ready: Boolean(preview.currentSnippet),
        }
      : null;

  const handleToggleSolo = (key: TrackKey) => {
    song.setTracks((prev) => ({ ...prev, [key]: { ...prev[key], solo: !prev[key].solo } }));
  };

  const handleToggleMute = (key: TrackKey) => {
    song.setTracks((prev) => ({ ...prev, [key]: { ...prev[key], mute: !prev[key].mute } }));
  };

  const handleBackingOverrideChange = (shift: number | null) => {
    song.setBackingOverride(shift);
    song.applyAbPreset('mix_preview');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <ProjectHeader
        project={song.project}
        projectName={song.projectName}
        sourceArtifact={song.artifacts.source}
        onProjectNameChange={song.setProjectName}
        onBackToList={() => {
          player.stopPlayback();
          preview.stopSnip();
          navigate('/projects');
        }}
        onNewProject={() => navigate('/projects/new')}
      />

      <WorkflowSteps
        step={song.step}
        completedMax={song.completedMax}
        busyAction={song.busyAction}
        activeJobId={activeJobId}
        jobMsg={song.jobMsg}
        jobProgress={song.jobProgress}
        onSelectStep={song.openStep}
        onCancelJob={() => void cancelActiveJob().catch((err) => song.setErrorMsg(err.message))}
      />

      <TrackTimeline
        activeLanes={activeLanes}
        tracks={song.tracks}
        anySolo={anySolo}
        peaksMap={player.peaksMap}
        playProgress={player.playProgress}
        snippetBand={snippetBand}
        onToggleSolo={handleToggleSolo}
        onToggleMute={handleToggleMute}
        onScrub={(r) => {
          player.setPlayProgress(r);
          if (song.step === 3 && song.durationSec > 0) {
            preview.setSnipStartSec(
              Math.max(0, Math.min(Math.max(0, song.durationSec - preview.snipLenSec), Math.round(r * song.durationSec))),
            );
          }
          if (player.playing) player.startPlaybackAt(r);
        }}
      />

      <section style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 248px' }}>
        <div className="scroll-page" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {song.errorMsg && (
            <div
              className="studio-panel"
              style={{
                padding: '10px 14px',
                borderColor: 'rgba(224,108,117,0.45)',
                color: '#f0959c',
                fontSize: 12.5,
              }}
            >
              {song.errorMsg}
            </div>
          )}

          {song.step === 1 && (
            <ImportPanel
              sourceArtifact={song.artifacts.source}
              durationSec={song.durationSec}
              onUploadSource={(file) => void song.uploadSource(file)}
              onNextStep={() => song.setStep(2)}
            />
          )}

          {song.step === 2 && (
            <SeparationPanel
              form={separation.form}
              uvrModels={uvrModels}
              hasSource={Boolean(song.artifacts.source)}
              hasSeparated={Boolean(song.artifacts.vocals && song.artifacts.instrumental)}
              busy={Boolean(song.busyAction)}
              onUpdateForm={separation.updateForm}
              onStartSeparation={() => void separation.runSeparation()}
              onNextStep={() => song.setStep(3)}
            />
          )}

          {song.step === 3 && (
            <ConversionPanel
              form={conversion.form}
              conversionParams={conversion.conversionParams}
              previewParams={preview.previewParams}
              pitchEnabled={conversion.pitchEnabled}
              seedModels={seedModels}
              rvcModels={rvcModels}
              selectedRvcModel={conversion.selectedRvcModel}
              rvcRuntimeOk={rvcRuntimeOk}
              rvcBaseAssetsOk={rvcBaseAssetsOk}
              rvcModelDir={rvcModelDir}
              referenceArtifact={song.artifacts.reference}
              hasVocals={Boolean(song.artifacts.vocals)}
              hasConvertedVocal={Boolean(song.artifacts.converted_vocal)}
              vaultRefs={vaultRefs}
              snipLenSec={preview.snipLenSec}
              currentSnippet={preview.currentSnippet}
              snipPlaying={preview.snipPlaying}
              busy={Boolean(song.busyAction)}
              onUpdateForm={conversion.updateForm}
              onUploadRef={(file) => void conversion.uploadRef(file)}
              onClearRef={() => song.setArtifacts((prev) => ({ ...prev, reference: undefined }))}
              onReuseVaultRef={(item) => void conversion.reuseVaultRef(item)}
              onOpenModelsPage={() => navigate('/models?category=rvc')}
              onOpenRvcImport={() => setShowRvcImport(true)}
              onSelectSnipLen={preview.setSnipLenSec}
              onPlaySnippet={(id) => void preview.playSnippet(id)}
              onGeneratePreview={() => void preview.runSnippetPreview()}
              onRunFullConversion={() => void conversion.runFullConversion()}
              onNextStep={() => song.openStep(4)}
            />
          )}

          {song.step === 4 && (
            <ComparisonPanel
              abMode={song.abMode}
              audibleNames={audibleNames}
              convertedVocal={song.artifacts.converted_vocal}
              hasInstrumental={Boolean(song.artifacts.instrumental)}
              durationSec={song.durationSec}
              rendered={rendered}
              renderedPitch={renderedPitch}
              backingPitch={backingPitch}
              backingOverride={song.backingOverride}
              backingLoading={song.backingLoading}
              onSelectAbMode={song.applyAbPreset}
              onBackingOverrideChange={handleBackingOverrideChange}
              onBackToConversion={() => song.setStep(3)}
              onNextStep={() => song.openStep(5)}
            />
          )}

          {song.step === 5 && (
            <MixingPanel
              form={mixing.form}
              mixPresets={mixing.mixPresets}
              vocalsArtifact={song.artifacts.vocals}
              convertedVocal={song.artifacts.converted_vocal}
              instrumentalArtifact={song.artifacts.instrumental}
              mixArtifact={song.artifacts.mix}
              rendered={rendered}
              renderedPitch={renderedPitch}
              backingPitch={backingPitch}
              backingOverride={song.backingOverride}
              backingLoading={song.backingLoading}
              matchOriginal={matchOriginal}
              busy={Boolean(song.busyAction)}
              onUpdateForm={mixing.updateForm}
              onApplyPreset={mixing.applyMixPreset}
              onToggleLiveOptimize={(enabled) => {
                mixing.updateForm({ liveOptimize: enabled });
                song.applyAbPreset('mix_preview');
              }}
              onBalanceModeChange={(balanceMode) => {
                mixing.updateForm({ balanceMode });
                song.applyAbPreset('mix_preview');
              }}
              onBackingOverrideChange={handleBackingOverrideChange}
              onExportMix={() => void mixing.runExportMix()}
            />
          )}
        </div>

        <MasterMeter
          vu={player.vu}
          vocalDb={mixing.form.vocalDb}
          instDb={mixing.form.instDb}
          busyAction={song.busyAction}
          jobMsg={song.jobMsg}
          jobProgress={song.jobProgress}
          onVocalDbChange={(vocalDb) => mixing.updateForm({ vocalDb })}
          onInstDbChange={(instDb) => mixing.updateForm({ instDb })}
        />
      </section>

      <PlaybackBar
        title={song.artifacts.source?.filename ?? song.projectName}
        hasLanes={activeLanes.length > 0}
        audibleNames={audibleNames}
        step={song.step}
        liveOptimize={mixing.form.liveOptimize}
        playing={player.playing}
        loopEnabled={player.loopEnabled}
        playProgress={player.playProgress}
        durationSec={song.durationSec}
        masterVol={player.masterVol}
        onSeekToStart={() => {
          player.setPlayProgress(0);
          if (player.playing) player.startPlaybackAt(0);
        }}
        onTogglePlay={player.togglePlayback}
        onStop={() => {
          player.stopPlayback();
          player.setPlayProgress(0);
        }}
        onToggleLoop={() => player.setLoopEnabled((v) => !v)}
        onScrub={(r) => {
          player.setPlayProgress(r);
          if (player.playing) player.startPlaybackAt(r);
        }}
        onMasterVolChange={player.setMasterVol}
      />

      <ModelImportModal
        open={showRvcImport}
        defaultEngine="rvc"
        lockEngine
        onClose={() => setShowRvcImport(false)}
        onImported={async ({ model }) => {
          await song.refreshModels();
          if (model?.id) conversion.updateForm({ rvcModel: model.id });
        }}
      />
    </div>
  );
};
