import React from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Square } from 'lucide-react';
import { useSettingsStore } from '@/stores/settingsStore';
import { AutoTunePanel } from '../components/AutoTunePanel';
import { DeviceModelPanel } from '../components/DeviceModelPanel';
import { EffectsPresetPanel } from '../components/EffectsPresetPanel';
import { EngineParamsPanel } from '../components/EngineParamsPanel';
import { NoiseGatePanel } from '../components/NoiseGatePanel';
import { RealtimeHotkeysPanel } from '../components/RealtimeHotkeysPanel';
import { RealtimeRecorderPanel } from '../components/RealtimeRecorderPanel';
import { RealtimeToolbar } from '../components/RealtimeToolbar';
import { TelemetryPanel } from '../components/TelemetryPanel';
import { useRealtimeSession } from '../hooks/useRealtimeSession';

export const RealtimePage: React.FC = () => {
  const navigate = useNavigate();
  const { runtimeMode } = useSettingsStore();
  const rt = useRealtimeSession();

  const overloaded = rt.enabled && rt.inferMs > rt.params.blockTime;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <RealtimeToolbar
        engine={rt.params.engine}
        enabled={rt.enabled}
        starting={rt.starting}
        startingElapsedSec={rt.startingElapsedSec}
        statusText={rt.statusText}
        onSelectEngine={(engine) => rt.updateParams({ engine })}
        onStart={() => void rt.startRealtime()}
        onStop={rt.stopRealtime}
      />

      <div className="scroll-page">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 1260, margin: '0 auto' }}>
          {rt.starting && (
            <div
              className="studio-panel"
              style={{
                padding: '13px 16px',
                borderColor: 'rgba(217,155,67,0.52)',
                background: 'rgba(217,155,67,0.07)',
                display: 'flex',
                flexDirection: 'column',
                gap: 9,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span className="spin-ring" style={{ width: 14, height: 14, color: 'var(--accent-amber)' }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                      正在启动 {rt.params.engine === 'rvc' ? 'RVC' : 'Seed-VC'} 实时变声…
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                      {rt.startingStage || '正在加载模型并预热推理引擎，请稍候…'}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                  <span className="mono" style={{ fontSize: 12, color: 'var(--accent-amber)', fontWeight: 600 }}>
                    已耗时 {rt.startingElapsedSec} 秒
                  </span>
                  <button
                    type="button"
                    className="btn btn-danger-soft"
                    style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                    onClick={rt.stopRealtime}
                  >
                    <Square size={10} /> 取消启动
                  </button>
                </div>
              </div>
              <div className="indeterminate-track">
                <div className="indeterminate-bar" />
              </div>
            </div>
          )}

          {rt.micDisconnected && (
            <div
              className="studio-panel"
              style={{
                padding: '12px 16px',
                borderColor: rt.micDeviceRecovered ? 'rgba(52,211,153,0.5)' : 'rgba(245,166,35,0.55)',
                background: rt.micDeviceRecovered ? 'rgba(52,211,153,0.08)' : 'rgba(245,166,35,0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                fontSize: 13,
              }}
            >
              <span>
                {rt.micDeviceRecovered
                  ? '已检测到音频输入设备恢复，点击右侧按钮可重新连接麦克风并恢复实时会话与热键。'
                  : '麦克风已断开，实时音频采集与全局热键已安全停止。重新插入设备后可点击右侧按钮显式重连。'}
              </span>
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 28, fontSize: 12 }}
                onClick={() => void rt.reconnectAfterMicRecovery()}
              >
                重新连接设备并启动
              </button>
            </div>
          )}

          {rt.errorMessage && (
            <div
              className="studio-panel"
              style={{ padding: '12px 16px', borderColor: 'rgba(251,113,133,0.55)', color: '#fecdd3' }}
            >
              {rt.errorMessage}
            </div>
          )}

          {runtimeMode === 'cloud' && (
            <div
              className="studio-panel"
              style={{
                padding: '12px 16px',
                borderColor: 'rgba(56,189,248,0.35)',
                fontSize: 13,
                color: '#bae6fd',
              }}
            >
              提示：当前处于云端模式，低延迟实时麦克风变声推荐在桌面端本地 GPU 运行以获得 &lt; 220ms 端到端体验。
            </div>
          )}

          {overloaded && (
            <div
              className="studio-panel"
              style={{
                padding: '12px 16px',
                borderColor: 'rgba(251,113,133,0.55)',
                background: 'rgba(251,113,133,0.1)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                color: '#fecdd3',
                fontSize: 13,
              }}
            >
              <AlertTriangle size={17} />
              单块推理耗时 ({rt.inferMs} ms) 已超出分块时长 ({rt.params.blockTime} ms)，请降低推理负载或使用下方“自动调优”调整分块与缓冲。
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(0, 1fr)', gap: 18, alignItems: 'start' }}>
            {/* Left Column: Device, Gate, Engine Params, Live FX + Presets + VST3 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
              <div className="studio-panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
                <DeviceModelPanel
                  engine={rt.params.engine}
                  enabled={rt.enabled}
                  starting={rt.starting}
                  inputDevices={rt.inputDevices}
                  outputDevices={rt.outputDevices}
                  selectedInputId={rt.selectedInputId}
                  selectedOutputId={rt.selectedOutputId}
                  activeModels={rt.activeModels}
                  selectedModelId={rt.selectedRealtimeModelId}
                  capabilities={rt.capabilities}
                  rvcCapabilities={rt.rvcCapabilities}
                  vaultRefs={rt.vaultRefs}
                  referenceArtifactId={rt.referenceArtifactId}
                  referenceName={rt.referenceName}
                  uploadingReference={rt.uploadingReference}
                  onSelectInput={rt.setSelectedInputId}
                  onSelectOutput={rt.setSelectedOutputId}
                  onSelectModel={rt.setSelectedRealtimeModelId}
                  onSelectReference={rt.selectReferenceById}
                  onUploadReference={(file) => void rt.handleReferenceUpload(file)}
                  onOpenRvcModels={() => navigate('/models?category=rvc')}
                />

                <NoiseGatePanel
                  enabled={rt.enabled}
                  probingMic={rt.probingMic}
                  gateEnabled={rt.gateEnabled}
                  gateThresholdDb={rt.gateThresholdDb}
                  inputDb={rt.inputDb}
                  gateOpen={rt.gateOpen}
                  onToggleProbe={() => (rt.probingMic ? rt.stopMicProbe() : void rt.startMicProbe())}
                  onGateEnabledChange={rt.setGateEnabled}
                  onGateThresholdChange={rt.setGateThresholdDb}
                />

                <EngineParamsPanel
                  params={rt.params}
                  disabled={rt.enabled || rt.starting}
                  enabled={rt.enabled}
                  starting={rt.starting}
                  rvcPitchSupported={rt.rvcPitchSupported}
                  appliedRvcPitchShift={rt.appliedRvcPitchShift}
                  onUpdateParams={rt.updateParams}
                />
              </div>

              <EffectsPresetPanel
                effects={rt.effects}
                effectsActive={rt.effectsActive}
                presets={rt.allPresets}
                activePresetId={rt.activePresetId}
                vstInfo={rt.vstInfo}
                vstError={rt.vstError}
                loadingVst={rt.loadingVst}
                onUpdateEffects={rt.updateEffects}
                onSelectPreset={rt.selectPreset}
                onSaveCustomPreset={rt.saveCustomPreset}
                onDeleteCustomPreset={rt.deleteCustomPreset}
                onRefreshVst={() => void rt.refreshVstPlugins()}
              />
            </div>

            {/* Right Column: Telemetry, Hotkeys/Bypass, Dual-Track Recorder, Hardware Auto-Tune */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
              <TelemetryPanel
                monitor={rt.monitor}
                starting={rt.starting}
                startingElapsedSec={rt.startingElapsedSec}
                enabled={rt.enabled}
                latencyMs={rt.latencyMs}
                inferMs={rt.inferMs}
                effectsMs={rt.effectsMs}
                vstMs={rt.vstMs}
                vstLatencySamples={rt.vstLatencySamples}
                droppedBlocks={rt.droppedBlocks}
                bypassed={rt.bypassed}
                recording={rt.recording}
                overloaded={overloaded}
                vu={rt.vu}
                statusText={rt.statusText}
                onMonitorChange={rt.setMonitor}
              />

              <RealtimeHotkeysPanel
                sessionEnabled={rt.enabled}
                bypassed={rt.bypassed}
                pttMode={rt.pttMode}
                pttKey={rt.pttKey}
                nextKey={rt.nextKey}
                hotkeysConnected={rt.hotkeysConnected}
                hotkeyStatus={rt.hotkeyStatus}
                onToggleBypass={rt.setBypassEnabled}
                onPttModeChange={rt.handlePttModeChange}
                onPttKeyChange={rt.setPttKey}
                onNextKeyChange={rt.setNextKey}
                onConnectHotkeys={rt.connectHotkeys}
                onDisconnectHotkeys={rt.disconnectHotkeys}
                onSwitchNextVoice={rt.switchNextVoice}
              />

              <RealtimeRecorderPanel
                sessionEnabled={rt.enabled}
                recording={rt.recording}
                compensationMs={rt.compensationMs}
                recordings={rt.recordings}
                onCompensationChange={rt.setCompensationMs}
                onStartRecording={() => void rt.startRecording()}
                onStopRecording={rt.stopRecording}
                onRecoverRecordings={() => void rt.recoverSavedRecordings()}
              />

              <AutoTunePanel
                gpu={rt.gpu}
                blockTime={rt.params.blockTime}
                bufferMs={rt.bufferMs}
                droppedBlocks={rt.droppedBlocks}
                latencyMs={rt.latencyMs}
                inferMs={rt.inferMs}
                sessionEnabled={rt.enabled}
                tuningBusy={rt.tuningBusy}
                recommendation={rt.tuneRecommendation}
                canRestorePrevious={rt.canRestorePrevious}
                onBufferMsChange={rt.setBufferMs}
                onRefreshHardware={rt.refreshHardware}
                onRunAutoTune={() => void rt.runAutoTune()}
                onApplyRecommendation={rt.applyTuneRecommendation}
                onRestorePrevious={rt.restorePreviousTuning}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
