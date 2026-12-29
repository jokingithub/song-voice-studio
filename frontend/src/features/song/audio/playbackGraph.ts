import type { TrackKey } from '../types';
import {
  applyLiveDspGains,
  computeLiveDspValues,
  computeTrackEffectiveGain,
  type DspGainGroups,
  type LiveMixingSettings,
} from './liveMixing';

const TRACK_ORDER: TrackKey[] = ['source', 'vocals', 'inst', 'converted', 'mix'];

interface ActiveTrackNode {
  key: TrackKey;
  src: AudioBufferSourceNode;
  gain: GainNode;
}

export interface StartPlaybackOptions {
  ratio: number;
  durationSec: number;
  masterVol: number;
  backingLoading: boolean;
  settings: LiveMixingSettings;
  onTick: (progress: number, vu: [number, number]) => void;
  onEnd: () => void;
}

export class MultitrackPlaybackGraph {
  private ctx: AudioContext | null = null;
  private activeNodes: ActiveTrackNode[] = [];
  private dspNodes: DspGainGroups = { clarityGains: [], room1Gains: [], room2Gains: [] };
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private timerId: number | null = null;
  private playStartCtx = 0;
  private playStartOffset = 0;

  ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioContext();
    }
    return this.ctx;
  }

  stop(): void {
    for (const node of this.activeNodes) {
      try {
        node.src.stop();
      } catch {
        // Already stopped.
      }
      try {
        node.src.disconnect();
        node.gain.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
    }
    this.activeNodes = [];
    this.dspNodes = { clarityGains: [], room1Gains: [], room2Gains: [] };
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  dispose(): void {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.masterGain = null;
    this.analyser = null;
  }

  updateMasterVolume(masterVol: number): void {
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(masterVol, this.ctx.currentTime, 0.02);
    }
  }

  updateLiveMix(settings: LiveMixingSettings): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const node of this.activeNodes) {
      try {
        node.gain.gain.setTargetAtTime(computeTrackEffectiveGain(node.key, settings), now, 0.02);
      } catch {
        // Ignore disposed node errors.
      }
    }
    applyLiveDspGains(this.ctx, this.dspNodes, settings);
  }

  start(buffers: Partial<Record<TrackKey, AudioBuffer>>, options: StartPlaybackOptions): boolean {
    this.stop();
    const dur = options.durationSec || buffers.source?.duration || 0;
    if (dur <= 0 || (computeTrackEffectiveGain('inst', options.settings) > 0 && options.backingLoading)) {
      return false;
    }

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const masterGain = ctx.createGain();
    masterGain.gain.value = options.masterVol;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    masterGain.connect(analyser);
    analyser.connect(ctx.destination);
    this.masterGain = masterGain;
    this.analyser = analyser;

    const offsetSec = Math.max(0, Math.min(dur - 0.05, options.ratio * dur));
    this.playStartOffset = offsetSec;
    this.playStartCtx = ctx.currentTime;

    const nextNodes: ActiveTrackNode[] = [];
    const clarityGains: GainNode[] = [];
    const room1Gains: GainNode[] = [];
    const room2Gains: GainNode[] = [];
    const { clarityGain, room1Gain, room2Gain } = computeLiveDspValues(options.settings);

    for (const key of TRACK_ORDER) {
      const buf = buffers[key];
      if (!buf || offsetSec >= buf.duration) continue;

      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = computeTrackEffectiveGain(key, options.settings);
      src.connect(gain);
      gain.connect(masterGain);

      if (key === 'vocals' || key === 'converted') {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 1800;
        const cg = ctx.createGain();
        cg.gain.value = clarityGain;
        gain.connect(hp);
        hp.connect(cg);
        cg.connect(masterGain);
        clarityGains.push(cg);

        const d1 = ctx.createDelay(0.1);
        d1.delayTime.value = 0.017;
        const rg1 = ctx.createGain();
        rg1.gain.value = room1Gain;
        gain.connect(d1);
        d1.connect(rg1);
        rg1.connect(masterGain);
        room1Gains.push(rg1);

        const d2 = ctx.createDelay(0.1);
        d2.delayTime.value = 0.031;
        const rg2 = ctx.createGain();
        rg2.gain.value = room2Gain;
        gain.connect(d2);
        d2.connect(rg2);
        rg2.connect(masterGain);
        room2Gains.push(rg2);
      }

      if (key === 'converted' && options.settings.matchOriginal && buffers.inst) {
        const instLength = buffers.inst.duration;
        if (Math.abs(buf.duration - instLength) <= Math.min(instLength * 0.001, 0.12)) {
          src.playbackRate.value = buf.duration / instLength;
        }
      }

      src.start(0, offsetSec * src.playbackRate.value);
      nextNodes.push({ key, src, gain });
    }

    if (nextNodes.length === 0) return false;

    this.activeNodes = nextNodes;
    this.dspNodes = { clarityGains, room1Gains, room2Gains };

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    this.timerId = window.setInterval(() => {
      const curSec = this.playStartOffset + (ctx.currentTime - this.playStartCtx);
      if (curSec >= dur) {
        options.onEnd();
        return;
      }
      analyser.getByteFrequencyData(freqData);
      let sum = 0;
      for (let i = 0; i < freqData.length; i++) sum += freqData[i];
      const lv = Math.min(0.96, (sum / (freqData.length * 255)) * 2.4 + 0.04);
      options.onTick(curSec / dur, [lv, Math.min(0.96, lv * (0.94 + Math.random() * 0.1))]);
    }, 45);

    return true;
  }
}
