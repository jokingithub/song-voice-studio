/* ==========================================================================
   声音研究中心 · Precision Live Studio Engine (Zero-Flicker DAW + Realtime WS)
   Full backend contract integration:
   - System & Live GPU Telemetry (nvidia-smi adaptive polling)
   - Decoupled Persistent Multi-Track DAW Timeline (Zoom, Hover Timecode, Drag Snippet)
   - Auto Project Persistence (?project= & localStorage) + Active Job Resume
   - Real Reference Voice Vault (Cross-project reuse + instant audition)
   - Live Seed-VC WebSocket Realtime Voice Changer (/api/v1/realtime/seedvc)
   ========================================================================== */

(() => {
  const ICONS = {
    upload: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/></svg>',
    play: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    pause: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
    terminal: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/></svg>',
    download: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>',
    refresh: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>',
    trash: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>',
    mic: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>',
    arrowRight: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>',
  };

  const STATUS_CN = {
    draft: '草稿',
    separated: '已分离',
    converted: '已变声',
    mixed: '已混音',
    queued: '排队中',
    running: '运行中',
    completed: '已完成',
    failed: '失败',
    cancelled: '已取消',
  };

  const LS_LAST_PROJ = 'svs_last_project_id';
  const SS_ACTIVE_JOB = 'svs_active_job';
  const LS_VOICE_META = 'svs_voice_meta_v1';
  const LS_VOICE_HIDDEN = 'svs_voice_hidden_v1';
  const VOICE_COVERS = ['./assets/voice-cover-amber.jpg', './assets/voice-cover-cyan.jpg', './assets/voice-cover-violet.jpg'];

  const state = {
    mode: 'desktop',
    page: 'workbench',
    step: 1,
    completedMax: 0,
    backendLive: false,
    apiUrlDesktop: 'http://127.0.0.1:8000',
    apiUrlCloud: 'https://gpu.my-studio.example.com',
    cloudAccessKey: '',
    system: {
      gpuName: '未连接本地服务',
      vramUsedMb: 0,
      vramTotalMb: 12200,
      utilizationPct: null,
      temperatureC: null,
      diskFreeGb: 0,
      storageRoot: './runtime',
      capabilities: {},
    },
    projectId: null,
    projectName: '未命名歌曲项目',
    artifacts: {
      source: null,
      vocals: null,
      instrumental: null,
      reference: null,
      preview: null,
      converted_vocal: null,
      mix: null,
    },
    audioData: {
      source: { buffer: null, peaks: null },
      vocals: { buffer: null, peaks: null },
      inst: { buffer: null, peaks: null },
      converted: { buffer: null, peaks: null },
      mix: { buffer: null, peaks: null },
      preview: { buffer: null, peaks: null },
      mix_preview: { buffer: null, peaks: null },
      reference: { buffer: null, peaks: null },
    },
    sourceMeta: { name: '', durationSec: 0, sampleRate: '--', channels: '--', sizeMb: '--' },
    sepDirty: false,
    convDirty: false,
    tracks: {
      source: { solo: false, mute: false },
      vocals: { solo: false, mute: false },
      inst: { solo: false, mute: false },
      converted: { solo: false, mute: false },
      mix: { solo: false, mute: false },
    },
    timelineZoom: 1, // 1 | 2 | 4
    sep: { model: 'bs-roformer', preset: 'vocal_quality', dereverb: false, denoise: false },
    engine: 'seedvc',
    seedvc: {
      voiceModelId: 'seedvc-base-f0',
      refName: '',
      refDurationSec: 0,
      refSampleRate: '--',
      refSizeKb: 0,
      recording: false,
      recSec: 0,
      playingRef: false,
      steps: 30,
      length: 1.0,
      cfgRate: 0.7,
      pitch: 0,
      autoF0: false,
    },
    snippet: {
      startSec: 0,
      lengthSec: 15,
      ready: false,
      dirty: false,
      ab: 'converted',
      playing: false,
      progress: 0,
    },
    abMode: 'converted', // 'source' | 'original' | 'converted' | 'mix_preview'
    mixPresets: [
      { id: 'standard', name: '标准', description: '只按人声和音乐音量混合', defaults: { auto_balance: false, music_ducking: false, ducking_db: 0.0, clarity: 0.0, naturalness: 0.0 } },
      { id: 'natural', name: '自然融合', description: '自动平衡音量，让音乐在人声出现时稍微退后', defaults: { auto_balance: true, music_ducking: true, ducking_db: 4.0, clarity: 0.35, naturalness: 0.25 } },
      { id: 'clear', name: '人声清楚', description: '让人声更容易听清', defaults: { auto_balance: true, music_ducking: true, ducking_db: 5.0, clarity: 0.65, naturalness: 0.15 } },
      { id: 'soft', name: '柔和', description: '让人声更柔和，保留更多音乐氛围', defaults: { auto_balance: true, music_ducking: true, ducking_db: 3.0, clarity: 0.25, naturalness: 0.45 } },
    ],
    mixControls: {
      vocal_gain_db: { min: -24, max: 24, step: 0.5 },
      instrumental_gain_db: { min: -24, max: 24, step: 0.5 },
      clarity: { min: 0, max: 1, step: 0.01 },
      naturalness: { min: 0, max: 1, step: 0.01 },
      ducking_db: { min: 0, max: 12, step: 0.5 },
    },
    mix: {
      preset: 'natural',
      liveOptimize: true,
      vocalDb: 0.0,
      instDb: 0.0,
      autoBalance: true,
      musicDucking: true,
      duckingDb: 4.0,
      clarity: 0.35,
      naturalness: 0.25,
      fadeIn: 0,
      fadeOut: 0,
      autoLoud: true,
      format: 'wav',
      sr: 44100,
    },
    mixPreview: {
      startSec: 0,
      lengthSec: 15,
      ready: false,
      dirty: false,
      ab: 'optimized', // 'raw' | 'optimized'
      playing: false,
      progress: 0,
      artifactId: null,
      presetName: '自然融合',
      segmentStartMs: 0,
      segmentEndMs: 15000,
    },
    playing: false,
    loopEnabled: false,
    playProgress: 0,
    masterVolume: 1.0,
    showLogs: false,
    busyAction: null,
    busyTitle: '',
    busyStartedAt: 0,
    job: { status: 'idle', progress: 0, message: '等待导入原唱音频', errorCode: null, errorMessage: null, elapsed: 0 },
    logs: [],
    models: [],
    history: [],
    referenceVault: [], // [{ sig, artifactId, projectId, projectName, filename, displayName, tags, promptText, note, coverIdx, pinned, standalone, durationSec, sampleRate, sizeKb }]
    vaultPlayingId: null,
    vaultQuery: '',
    vaultFilter: 'all', // 'all' | 'pinned' | 'short'
    vaultSort: 'default', // 'default' | 'duration' | 'name'
    realtime: {
      caps: null,
      devices: [],
      selectedDeviceId: '',
      voiceModelId: 'seedvc-realtime',
      referenceArtifactId: '',
      sampleRate: 16000,
      blockMs: 180,
      crossfadeMs: 40,
      diffusionSteps: 8,
      cfgRate: 0.7,
      maxPromptSec: 3,
      gateEnabled: true,
      gateThresholdDb: -42,
      gateHoldMs: 260,
      inputDb: -60,
      gateOpen: false,
      gatedFrames: 0,
      probingMic: false,
      monitorOutput: true,
      status: 'idle', // 'idle' | 'connecting' | 'running' | 'error'
      statusText: '未启动',
      modelLabel: '',
      modeLabel: '',
      deviceLabel: '',
      frameIndex: 0,
      inferenceMs: 0,
      blockTargetMs: 180,
      historyMs: [],
      errorMsg: '',
    },
    tts: {
      caps: null,
      projectId: null,
      projectName: '文本配音草稿',
      modelId: 'cosyvoice3-fun-0.5b',
      mode: 'cross_lingual', // 'zero_shot' | 'cross_lingual' | 'instruct'
      text: '欢迎来到声音研究中心，这是一个本地运行的 CosyVoice3 语音合成测试。',
      promptArtifact: null,
      promptText: '',
      instruction: '用温柔沉稳的旁白腔缓慢朗读',
      speed: 1.0,
      seed: '',
      fp16: true,
      textFrontend: false,
      refName: '',
      refDurationSec: 0,
      refSampleRate: '--',
      refSizeKb: 0,
      recording: false,
      recSec: 0,
      playingRef: false,
      takes: [],
      activeTakeId: null,
      playingTake: false,
      playProgress: 0,
      busy: false,
      statusMsg: '等待输入台词并选择参考音色',
      progress: 0,
      elapsed: 0,
      errorMsg: '',
    },
    historyQuery: '',
    historyStatus: 'all',
  };

  // Runtime handles
  let audioCtx = null;
  let activeNodes = [];
  let liveDspNodes = { clarityGains: [], room1Gains: [], room2Gains: [], instDuckGain: null };
  let liveMixCache = { vocalKey: null, vocalAutoScale: 1, instAutoScale: 1, vocalActivity: null, blockSec: 0.01 };
  let masterGainNode = null;
  let masterAnalyser = null;
  let playTimer = null;
  let playStartCtxTime = 0;
  let playStartOffsetSec = 0;
  let isScrubbing = false;

  let refSourceNode = null;
  let vaultSourceNode = null;
  let snippetSourceNode = null;
  let snippetTimer = null;
  let mixPreviewNodes = [];
  let mixPreviewTimer = null;
  let ttsRefAudio = { buffer: null, peaks: null };
  let ttsRefSourceNode = null;
  let ttsTakeSourceNode = null;
  let ttsTakeTimer = null;
  let ttsRecMedia = null;
  let ttsRecChunks = [];
  let ttsRecTimer = null;
  let ttsBusyTimer = null;
  let mediaRecorder = null;
  let recChunks = [];
  let recTimer = null;
  let busyTickTimer = null;
  let telemetryTimer = null;

  // Workbench decoupled mount state
  let wbMounted = false;
  let lastTimelineSignature = '';
  let snippetDragMode = null; // 'move' | 'start' | 'end' | null

  // Realtime WebSocket streaming handles
  let rtWs = null;
  let rtStream = null;
  let rtCtx = null;
  let rtProcessor = null;
  let rtProbeStream = null;
  let rtProbeCtx = null;
  let rtProbeTimer = null;
  let rtInFlight = false;
  let rtGateHoldBlocks = 0;
  let rtSampleBuffer = [];
  let rtBlockFrames = 2880;
  let rtTargetSr = 16000;
  let rtNextPlayTime = 0;

  // =========================================================================
  // Core Helpers
  // =========================================================================
  function apiBase() {
    return (state.mode === 'desktop' ? state.apiUrlDesktop : state.apiUrlCloud).replace(/\/$/, '');
  }

  function wsBase() {
    return apiBase().replace(/^http/i, 'ws');
  }

  function apiHeaders(extra = {}) {
    const h = { ...extra };
    if (state.mode === 'cloud' && state.cloudAccessKey) h['Authorization'] = `Bearer ${state.cloudAccessKey}`;
    return h;
  }

  function logLine(msg) {
    const ts = new Date().toTimeString().slice(0, 8);
    state.logs.push(`[${ts}] ${msg}`);
    if (state.logs.length > 90) state.logs.shift();
  }

  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function fmtTime(sec, tenth = false) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60).toString().padStart(2, '0');
    const r = Math.floor(s % 60).toString().padStart(2, '0');
    return tenth ? `${m}:${r}.${Math.floor((s % 1) * 10)}` : `${m}:${r}`;
  }

  async function apiFetch(path, options = {}) {
    const res = await fetch(`${apiBase()}${path}`, {
      ...options,
      headers: apiHeaders(options.headers || {}),
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const err = await res.json();
        if (typeof err.detail === 'string') detail = err.detail;
        else if (Array.isArray(err.detail) && err.detail[0]?.msg) detail = err.detail[0].msg;
        else if (err.error?.message) detail = err.error.message;
      } catch {}
      throw new Error(detail);
    }
    return res.status === 204 ? null : res.json();
  }

  function artifactDownloadUrl(artifactId) {
    return `${apiBase()}/api/v1/artifacts/${artifactId}/download`;
  }

  function persistCurrentProject(projectId) {
    try {
      if (projectId) {
        localStorage.setItem(LS_LAST_PROJ, projectId);
        const url = new URL(window.location.href);
        url.searchParams.set('project', projectId);
        window.history.replaceState({}, '', url.toString());
      } else {
        localStorage.removeItem(LS_LAST_PROJ);
        const url = new URL(window.location.href);
        url.searchParams.delete('project');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {}
  }

  function saveActiveJobSession(payload) {
    try {
      if (payload) sessionStorage.setItem(SS_ACTIVE_JOB, JSON.stringify(payload));
      else sessionStorage.removeItem(SS_ACTIVE_JOB);
    } catch {}
  }

  // =========================================================================
  // Audio Decoding & WAV Encoding
  // =========================================================================
  async function decodeAudioToPeaks(arrayBuffer, peakCount = 280) {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const buffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    const ch = buffer.getChannelData(0);
    const step = Math.max(1, Math.floor(ch.length / peakCount));
    const peaks = [];
    let max = 0.005;
    for (let i = 0; i < peakCount; i++) {
      let p = 0;
      const base = i * step;
      const stride = Math.max(1, Math.floor(step / 12));
      for (let j = 0; j < step; j += stride) {
        const v = Math.abs(ch[base + j] || 0);
        if (v > p) p = v;
      }
      peaks.push(p);
      if (p > max) max = p;
    }
    return { buffer, peaks: peaks.map((p) => Math.max(0.04, p / max)) };
  }

  async function fetchAndDecodeArtifact(artifactId, trackKey, peakCount = 280) {
    const res = await fetch(artifactDownloadUrl(artifactId), { headers: apiHeaders() });
    if (!res.ok) throw new Error(`下载产物失败 (HTTP ${res.status})`);
    const decoded = await decodeAudioToPeaks(await res.arrayBuffer(), peakCount);
    state.audioData[trackKey] = decoded;
    if (trackKey === 'vocals' || trackKey === 'converted' || trackKey === 'inst') {
      recomputeLiveMixAnalysis();
    }
    return decoded;
  }

  function computeBufferRms(buffer) {
    if (!buffer || !buffer.length) return 0;
    const chCount = buffer.numberOfChannels;
    let sumSq = 0;
    let total = 0;
    const stride = Math.max(1, Math.floor(buffer.length / 240000));
    for (let c = 0; c < chCount; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < data.length; i += stride) {
        const v = data[i];
        sumSq += v * v;
        total++;
      }
    }
    return total ? Math.sqrt(sumSq / total) : 0;
  }

  function boundedRmsScale(rms, target) {
    if (rms <= 1e-7) return 1;
    const minS = Math.pow(10, -12 / 20);
    const maxS = Math.pow(10, 12 / 20);
    return Math.max(minS, Math.min(maxS, target / rms));
  }

  function recomputeLiveMixAnalysis() {
    const vocalKey = state.audioData.converted.buffer ? 'converted' : state.audioData.vocals.buffer ? 'vocals' : null;
    const vBuf = vocalKey ? state.audioData[vocalKey].buffer : null;
    const iBuf = state.audioData.inst.buffer;

    const vRms = computeBufferRms(vBuf);
    const iRms = computeBufferRms(iBuf);
    liveMixCache.vocalKey = vocalKey;
    liveMixCache.vocalAutoScale = vBuf ? boundedRmsScale(vRms, 0.12) : 1;
    liveMixCache.instAutoScale = iBuf ? boundedRmsScale(iRms, 0.09) : 1;

    if (!vBuf) {
      liveMixCache.vocalActivity = null;
      return;
    }

    // Match backend AudioMixer._duck_music 10ms envelope + q20/q80 + 20ms attack / 180ms release
    const sr = vBuf.sampleRate;
    const blockFrames = Math.max(64, Math.round(sr * 0.01));
    const blockSec = blockFrames / sr;
    const blockCount = Math.ceil(vBuf.length / blockFrames);
    const ch0 = vBuf.getChannelData(0);
    const ch1 = vBuf.numberOfChannels > 1 ? vBuf.getChannelData(1) : null;
    const blockEnv = new Float32Array(blockCount);

    for (let b = 0; b < blockCount; b++) {
      const start = b * blockFrames;
      const end = Math.min(vBuf.length, start + blockFrames);
      const stride = Math.max(1, Math.floor((end - start) / 24));
      let acc = 0;
      let n = 0;
      for (let i = start; i < end; i += stride) {
        const amp = ch1 ? (Math.abs(ch0[i]) + Math.abs(ch1[i])) * 0.5 : Math.abs(ch0[i]);
        acc += amp;
        n++;
      }
      blockEnv[b] = n ? acc / n : 0;
    }

    const sorted = Float32Array.from(blockEnv).sort();
    const quiet = sorted[Math.floor(sorted.length * 0.2)] || 0;
    const active = sorted[Math.floor(sorted.length * 0.8)] || 0;
    const smoothed = new Float32Array(blockCount);

    if (active > quiet + 1e-7) {
      const attack = 1 - Math.exp(-blockSec / 0.02);
      const release = 1 - Math.exp(-blockSec / 0.18);
      let cur = 0;
      const span = active - quiet;
      for (let b = 0; b < blockCount; b++) {
        const tgt = Math.max(0, Math.min(1, (blockEnv[b] - quiet) / span));
        const coef = tgt > cur ? attack : release;
        cur += coef * (tgt - cur);
        smoothed[b] = cur;
      }
    }
    liveMixCache.blockSec = blockSec;
    liveMixCache.vocalActivity = smoothed;
  }

  function isLiveOptimizationActive() {
    return Boolean(state.step === 5 && state.mix.liveOptimize);
  }

  function ensureLiveMixMonitoring() {
    if (state.step !== 5) return;
    const vocalKey = state.artifacts.converted_vocal ? 'converted' : state.artifacts.vocals ? 'vocals' : null;
    if (!vocalKey || !state.artifacts.instrumental) return;
    const lanes = getActiveLanes();
    const anySolo = lanes.some((l) => state.tracks[l.key]?.solo);
    const vocalAudible = anySolo ? state.tracks[vocalKey]?.solo : !state.tracks[vocalKey]?.mute;
    const instAudible = anySolo ? state.tracks.inst?.solo : !state.tracks.inst?.mute;
    const mixAudible = Boolean(state.artifacts.mix && (anySolo ? state.tracks.mix?.solo : !state.tracks.mix?.mute));
    if (mixAudible || !vocalAudible || !instAudible) {
      for (const k of ['source', 'vocals', 'inst', 'converted', 'mix']) {
        state.tracks[k].solo = false;
        state.tracks[k].mute = true;
      }
      state.tracks[vocalKey].mute = false;
      state.tracks.inst.mute = false;
      syncTrackLaneStates();
    }
    applyLiveMixDSP();
  }

  function applyLiveMixDSP(curSec = null) {
    applyLiveTrackGains();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const active = isLiveOptimizationActive();
    const clarityVal = active ? 0.35 * (state.mix.clarity || 0) : 0;
    const room1Val = active ? 0.045 * (state.mix.naturalness || 0) : 0;
    const room2Val = active ? 0.025 * (state.mix.naturalness || 0) : 0;

    for (const g of liveDspNodes.clarityGains) {
      try { g.gain.setTargetAtTime(clarityVal, now, 0.02); } catch {}
    }
    for (const g of liveDspNodes.room1Gains) {
      try { g.gain.setTargetAtTime(room1Val, now, 0.02); } catch {}
    }
    for (const g of liveDspNodes.room2Gains) {
      try { g.gain.setTargetAtTime(room2Val, now, 0.02); } catch {}
    }

    if (liveDspNodes.instDuckGain) {
      let duckLin = 1;
      if (active && state.mix.musicDucking && state.mix.duckingDb > 0 && liveMixCache.vocalActivity) {
        const sec = curSec !== null ? curSec : state.playProgress * (state.sourceMeta.durationSec || 0);
        const idx = Math.max(0, Math.min(liveMixCache.vocalActivity.length - 1, Math.floor(sec / (liveMixCache.blockSec || 0.01))));
        const act = liveMixCache.vocalActivity[idx] || 0;
        duckLin = Math.pow(10, (-state.mix.duckingDb * act) / 20);
      }
      try { liveDspNodes.instDuckGain.gain.setTargetAtTime(duckLin, now, 0.018); } catch {}
    }
  }

  function encodeAudioBufferToWavFile(buffer, filename) {
    const numCh = Math.min(2, buffer.numberOfChannels);
    const sr = buffer.sampleRate;
    const len = buffer.length;
    const dataSize = len * numCh * 2;
    const ab = new ArrayBuffer(44 + dataSize);
    const v = new DataView(ab);
    const ws = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
    ws(0, 'RIFF');
    v.setUint32(4, 36 + dataSize, true);
    ws(8, 'WAVEfmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, numCh, true);
    v.setUint32(24, sr, true);
    v.setUint32(28, sr * numCh * 2, true);
    v.setUint16(32, numCh * 2, true);
    v.setUint16(34, 16, true);
    ws(36, 'data');
    v.setUint32(40, dataSize, true);
    let offset = 44;
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < numCh; c++) {
        const s = Math.max(-1, Math.min(1, buffer.getChannelData(c)[i]));
        v.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      }
    }
    return new File([ab], filename, { type: 'audio/wav' });
  }

  // =========================================================================
  // Live Telemetry & Busy Feedback
  // =========================================================================
  function applySystemResponse(sys) {
    state.backendLive = true;
    state.system.gpuName = sys.gpu?.name || 'CPU 模式';
    state.system.vramUsedMb = sys.gpu?.vram_used_mb ?? 0;
    state.system.vramTotalMb = sys.gpu?.vram_total_mb ?? 12200;
    state.system.utilizationPct = sys.gpu?.utilization_pct ?? null;
    state.system.temperatureC = sys.gpu?.temperature_c ?? null;
    state.system.diskFreeGb = sys.disk_free_gb ?? 0;
    state.system.storageRoot = sys.storage_root || state.system.storageRoot;
    if (sys.capabilities) state.system.capabilities = sys.capabilities;
  }

  function scheduleTelemetryPoll() {
    clearTimeout(telemetryTimer);
    if (document.hidden) return;
    const delayMs = state.busyAction || state.realtime.status === 'running' ? 2000 : 5000;
    telemetryTimer = setTimeout(async () => {
      if (document.hidden) return;
      try {
        applySystemResponse(await apiFetch('/api/v1/system'));
      } catch {
        state.backendLive = false;
      }
      renderChrome();
      scheduleTelemetryPoll();
    }, delayMs);
  }

  function startBusy(action, title, initialMsg, jobId = null) {
    state.busyAction = action;
    state.busyTitle = title;
    state.busyStartedAt = Date.now();
    state.job = { status: 'running', progress: 5, message: initialMsg || `正在启动${title}...`, errorCode: null, errorMessage: null, elapsed: 0 };
    if (jobId && state.projectId) {
      saveActiveJobSession({ jobId, action, title, projectId: state.projectId, startedAt: state.busyStartedAt });
    }
    clearInterval(busyTickTimer);
    busyTickTimer = setInterval(() => {
      const sec = (Date.now() - state.busyStartedAt) / 1000;
      state.job.elapsed = Number(sec.toFixed(1));
      const elClock = document.getElementById('liveJobElapsed');
      if (elClock) elClock.textContent = `已耗时 ${fmtTime(sec, true)}`;
      const btnClock = document.getElementById('liveBtnElapsed');
      if (btnClock) btnClock.textContent = `${sec.toFixed(1)}s`;
      const dockClock = document.getElementById('dockElapsed');
      if (dockClock) dockClock.textContent = `已耗时 ${sec.toFixed(1)} 秒`;
    }, 200);
    if (state.page === 'workbench') {
      renderWorkbenchStepBar();
      renderWorkbenchBanner();
      renderWorkbenchTimeline();
      renderWorkbenchInspector();
      renderEngineBox();
    }
    scheduleTelemetryPoll();
  }

  function endBusy() {
    clearInterval(busyTickTimer);
    busyTickTimer = null;
    state.busyAction = null;
    state.busyTitle = '';
    saveActiveJobSession(null);
    scheduleTelemetryPoll();
  }

  function updateActiveJobBanner() {
    const msgEl = document.getElementById('liveJobMessage');
    const pctEl = document.getElementById('liveJobPct');
    const fillEl = document.getElementById('liveJobFill');
    if (msgEl) msgEl.textContent = state.job.message;
    if (pctEl) pctEl.textContent = `${state.job.progress}%`;
    if (fillEl) fillEl.style.width = `${Math.max(8, state.job.progress)}%`;
  }

  async function pollJob(jobId, label, action) {
    if (state.projectId && action) {
      saveActiveJobSession({ jobId, action, title: label, projectId: state.projectId, startedAt: state.busyStartedAt || Date.now() });
    }
    const startTs = state.busyStartedAt || Date.now();
    while (true) {
      const job = await apiFetch(`/api/v1/jobs/${jobId}`);
      const elapsed = Number(((Date.now() - startTs) / 1000).toFixed(1));
      state.job = {
        status: job.status,
        progress: job.progress ?? 0,
        message: job.message || label,
        errorCode: job.error_code || null,
        errorMessage: job.error_message || null,
        elapsed,
      };
      updateActiveJobBanner();
      renderEngineBox();
      if (job.status === 'completed') {
        logLine(`[完成] ${label}（${elapsed} 秒）`);
        return job;
      }
      if (job.status === 'failed' || job.status === 'cancelled') {
        const msg = job.error_message || job.message || '任务失败';
        logLine(`[错误] ${label}：${job.error_code || ''} ${msg}`);
        throw new Error(msg);
      }
      await new Promise((r) => setTimeout(r, 850));
    }
  }

  // =========================================================================
  // Reference Voice Vault CRUD (Create, Search/Filter, Rename/Edit, Pin, Delete)
  // =========================================================================
  function readVoiceMetaMap() {
    try { return JSON.parse(localStorage.getItem(LS_VOICE_META) || '{}') || {}; } catch { return {}; }
  }

  function writeVoiceMetaMap(map) {
    try { localStorage.setItem(LS_VOICE_META, JSON.stringify(map)); } catch {}
  }

  function readHiddenVoiceSet() {
    try { return new Set(JSON.parse(localStorage.getItem(LS_VOICE_HIDDEN) || '[]') || []); } catch { return new Set(); }
  }

  function writeHiddenVoiceSet(setObj) {
    try { localStorage.setItem(LS_VOICE_HIDDEN, JSON.stringify(Array.from(setObj))); } catch {}
  }

  function saveVoiceMeta(sig, patch) {
    const map = readVoiceMetaMap();
    map[sig] = { ...(map[sig] || {}), ...patch };
    writeVoiceMetaMap(map);
    // Reflect immediately in-memory across all pages
    state.referenceVault = state.referenceVault.map((v) => {
      if (v.sig !== sig) return v;
      const m = map[sig];
      return {
        ...v,
        displayName: (m.name || '').trim() || v.filename,
        tags: Array.isArray(m.tags) ? m.tags : v.tags,
        promptText: m.promptText ?? v.promptText,
        note: m.note ?? v.note,
        coverIdx: typeof m.coverIdx === 'number' ? m.coverIdx : v.coverIdx,
        pinned: Boolean(m.pinned),
      };
    });
  }

  function getDisplayNameForFilename(filename) {
    const match = state.referenceVault.find((v) => v.filename === filename);
    return match ? match.displayName : filename;
  }

  async function loadReferenceVault() {
    if (!state.backendLive || !state.history.length) return;
    const metaMap = readVoiceMetaMap();
    const hiddenSet = readHiddenVoiceSet();
    const seen = new Set();
    const collected = [];
    const subset = state.history.slice(0, 40);
    await Promise.allSettled(
      subset.map(async (proj) => {
        const res = await apiFetch(`/api/v1/projects/${proj.id}/artifacts`);
        const items = res.items || [];
        const hasNonRef = items.some((x) => x.kind !== 'reference');
        const isStandalone = !hasNonRef && (proj.name.startsWith('音色库') || items.length <= 1);
        for (const a of items) {
          if (a.kind !== 'reference') continue;
          const sig = a.sha256 || `${a.filename}_${a.size_bytes}`;
          if (seen.has(sig) || hiddenSet.has(sig)) continue;
          seen.add(sig);
          const meta = metaMap[sig] || {};
          const fallbackName = proj.name.startsWith('音色库 · ')
            ? proj.name.replace(/^音色库 · /, '').trim()
            : a.filename.replace(/\.[^.]+$/, '');
          collected.push({
            sig,
            artifactId: a.id,
            projectId: proj.id,
            projectName: proj.name,
            filename: a.filename,
            displayName: (meta.name || '').trim() || fallbackName || a.filename,
            tags: Array.isArray(meta.tags) ? meta.tags : [],
            promptText: meta.promptText || '',
            note: meta.note || '',
            coverIdx: typeof meta.coverIdx === 'number' ? meta.coverIdx : (collected.length % 3),
            pinned: Boolean(meta.pinned),
            standalone: isStandalone,
            durationSec: a.duration_ms ? Number((a.duration_ms / 1000).toFixed(1)) : 0,
            sampleRate: a.sample_rate ? `${(a.sample_rate / 1000).toFixed(1)} kHz` : '--',
            sizeKb: a.size_bytes ? Math.round(a.size_bytes / 1024) : 0,
            createdAt: a.created_at,
          });
        }
      })
    );
    collected.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
    state.referenceVault = collected;
    if ((!state.realtime.referenceArtifactId || !collected.some((x) => x.artifactId === state.realtime.referenceArtifactId)) && collected.length) {
      state.realtime.referenceArtifactId = collected[0].artifactId;
    }
  }

  async function createStandaloneVoiceEntry({ file, name, tags, promptText, note, coverIdx, pinned }) {
    if (!state.backendLive) { toast('请先连接本地后端服务'); return null; }
    const cleanName = (name || '').trim() || file.name.replace(/\.[^.]+$/, '');
    const proj = await apiFetch('/api/v1/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `音色库 · ${cleanName}`, mode: 'song_conversion' }),
    });
    const form = new FormData();
    form.append('file', file);
    const art = await apiFetch(`/api/v1/projects/${proj.id}/reference`, { method: 'POST', body: form });
    const sig = art.sha256 || `${art.filename}_${art.size_bytes}`;
    const hidden = readHiddenVoiceSet();
    if (hidden.has(sig)) { hidden.delete(sig); writeHiddenVoiceSet(hidden); }
    saveVoiceMeta(sig, {
      name: cleanName,
      tags: tags || [],
      promptText: (promptText || '').trim(),
      note: (note || '').trim(),
      coverIdx: typeof coverIdx === 'number' ? coverIdx : 0,
      pinned: Boolean(pinned),
    });
    await refreshProjectList();
    await loadReferenceVault();
    return art;
  }

  async function deleteVoiceEntry(item) {
    if (!item) return;
    if (state.vaultPlayingId === item.artifactId) {
      if (vaultSourceNode) { try { vaultSourceNode.stop(); } catch {} vaultSourceNode = null; }
      state.vaultPlayingId = null;
    }
    if (item.standalone) {
      try {
        await apiFetch(`/api/v1/projects/${item.projectId}`, { method: 'DELETE' });
        const map = readVoiceMetaMap();
        delete map[item.sig];
        writeVoiceMetaMap(map);
        await refreshProjectList();
        await loadReferenceVault();
        toast(`已彻底删除音色「${item.displayName}」`);
      } catch (err) {
        toast(`删除失败：${err.message}`);
      }
    } else {
      const hidden = readHiddenVoiceSet();
      hidden.add(item.sig);
      writeHiddenVoiceSet(hidden);
      state.referenceVault = state.referenceVault.filter((v) => v.sig !== item.sig);
      toast(`已从音色库移除「${item.displayName}」（原工程音频保留不受影响）`);
    }
    if (state.page === 'voices') renderStage();
  }

  function closeVoiceModal() {
    const root = document.getElementById('voiceModalRoot');
    if (root) root.innerHTML = '';
  }

  function openStudioConfirm({ title, message, detail = '', confirmLabel = '确认删除', danger = true, onConfirm }) {
    closeVoiceModal();
    const root = document.getElementById('voiceModalRoot');
    if (!root) return;
    root.innerHTML = `
      <div class="crop-backdrop" id="voiceModalBackdrop">
        <div class="crop-dialog" style="width:min(420px,100%)" role="dialog" aria-modal="true" aria-label="${title}">
          <div class="crop-header" style="padding:13px 16px">
            <span style="font-size:13.5px;font-weight:600;color:var(--text-1)">${title}</span>
            <button id="btnConfClose" class="btn btn-ghost" type="button" style="height:24px;padding:0 7px">✕</button>
          </div>
          <div class="crop-body" style="padding:14px 16px;gap:8px">
            <div style="font-size:13px;color:var(--text-1);line-height:1.6">${message}</div>
            ${detail ? `<div style="font-size:11.5px;color:var(--text-3);line-height:1.5">${detail}</div>` : ''}
          </div>
          <div class="crop-footer" style="padding:10px 16px;justify-content:flex-end">
            <button id="btnConfCancel" class="btn" type="button">取消</button>
            <button id="btnConfOk" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button">${confirmLabel}</button>
          </div>
        </div>
      </div>
    `;
    document.getElementById('btnConfClose').onclick = closeVoiceModal;
    document.getElementById('btnConfCancel').onclick = closeVoiceModal;
    document.getElementById('voiceModalBackdrop').onclick = (e) => { if (e.target.id === 'voiceModalBackdrop') closeVoiceModal(); };
    document.getElementById('btnConfOk').onclick = async () => {
      const btn = document.getElementById('btnConfOk');
      if (btn) btn.disabled = true;
      closeVoiceModal();
      await onConfirm?.();
    };
  }

  function openVoiceModal({ mode = 'edit', item = null, prefillFile = null }) {
    closeVoiceModal();
    const isCreate = mode === 'create';
    const root = document.getElementById('voiceModalRoot');
    if (!root) return;

    const initName = isCreate
      ? (prefillFile ? prefillFile.name.replace(/\.[^.]+$/, '') : '')
      : (item?.displayName || '');
    const initTags = isCreate ? [] : [...(item?.tags || [])];
    const initPrompt = isCreate ? '' : (item?.promptText || '');
    const initNote = isCreate ? '' : (item?.note || '');
    let selCover = isCreate ? Math.floor(Math.random() * 3) : (item?.coverIdx ?? 0);
    let selFile = prefillFile || null;
    let selDurSec = 0;
    const presetTags = ['女声', '男声', '御姐', '少年', '温柔', '磁性', '旁白', '唱歌', '清亮'];

    root.innerHTML = `
      <div class="crop-backdrop" id="voiceModalBackdrop">
        <div class="crop-dialog" style="width:min(540px,100%)" role="dialog" aria-modal="true">
          <div class="crop-header">
            <div>
              <div style="font-size:14px;font-weight:600;color:var(--text-1)">${isCreate ? '新建参考音色' : '编辑音色信息'}</div>
              <div style="font-size:11.5px;color:var(--text-3);margin-top:2px">
                ${isCreate ? '上传或裁剪一段干声并命名，全站（歌曲/实时/配音）同步生效' : `原文件：${item.filename}（${item.durationSec} 秒 · ${item.sampleRate}）`}
              </div>
            </div>
            <button id="btnVmClose" class="btn btn-ghost" type="button" style="height:26px;padding:0 8px">✕</button>
          </div>

          <div class="crop-body" style="gap:12px">
            ${
              isCreate
                ? `<div>
                     <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
                       <span style="font-size:11.5px;color:var(--text-2)">参考干声文件（必填，推荐 5–15 秒）</span>
                       <button id="btnVmPickFile" class="tts-quick-chip" type="button">选择音频文件</button>
                       <input id="vmFileInp" type="file" accept=".wav,.mp3,.flac,.m4a,.ogg,.opus,audio/*" style="display:none" />
                     </div>
                     <div id="vmFileBox" class="surface-well" style="padding:9px 11px;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:var(--text-2);cursor:pointer">
                       <span id="vmFileName" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${selFile ? selFile.name : '点击选择本地 WAV / MP3 / FLAC 干声'}</span>
                       <button id="btnVmTrimPicked" class="tts-quick-chip" type="button" style="display:none">先裁剪</button>
                     </div>
                   </div>`
                : ''
            }

            <div>
              <div style="font-size:11.5px;color:var(--text-2);margin-bottom:5px">音色名称（全站显示名）</div>
              <input id="vmNameInp" class="field-input" placeholder="例如：御姐音 · 鹤纪、温柔男旁白" value="${initName.replace(/"/g, '&quot;')}" />
            </div>

            <div>
              <div style="font-size:11.5px;color:var(--text-2);margin-bottom:5px">标签（空格或逗号分隔）</div>
              <input id="vmTagsInp" class="field-input" placeholder="例如：女声, 御姐, 旁白" value="${initTags.join(', ')}" />
              <div class="tts-chip-row" style="margin-top:6px">
                ${presetTags.map((tg) => `<button type="button" class="tts-quick-chip ${initTags.includes(tg) ? 'active' : ''}" data-vm-tag="${tg}">${tg}</button>`).join('')}
              </div>
            </div>

            <div>
              <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--text-2);margin-bottom:5px">
                <span>参考音频对应原文（选填）</span>
                <span style="color:var(--text-3)">用于「文本配音」零样本克隆时自动填充</span>
              </div>
              <input id="vmPromptInp" class="field-input" placeholder="填写这段参考干声里说出的台词原文..." value="${initPrompt.replace(/"/g, '&quot;')}" />
            </div>

            <div>
              <div style="font-size:11.5px;color:var(--text-2);margin-bottom:5px">备注说明（选填）</div>
              <input id="vmNoteInp" class="field-input" placeholder="例如：适合抒情慢歌 / 语速偏柔" value="${initNote.replace(/"/g, '&quot;')}" />
            </div>

            <div>
              <div style="font-size:11.5px;color:var(--text-2);margin-bottom:6px">封面质感</div>
              <div class="voice-cover-picker">
                ${VOICE_COVERS.map((src, i) => `<button type="button" class="voice-cover-opt ${selCover === i ? 'active' : ''}" data-vm-cov="${i}"><img src="${src}" alt="" /></button>`).join('')}
              </div>
            </div>
          </div>

          <div class="crop-footer">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-2);cursor:pointer">
              <input id="vmPinChk" type="checkbox" ${item?.pinned ? 'checked' : ''} /> 收藏置顶
            </label>
            <div style="display:flex;gap:8px">
              <button id="btnVmCancel" class="btn" type="button">取消</button>
              <button id="btnVmSave" class="btn btn-primary" type="button">${isCreate ? '上传并保存音色' : '保存修改'}</button>
            </div>
          </div>
        </div>
      </div>
    `;

    let decodedPickedBuf = null;
    const inspectPickedFile = async (f) => {
      if (!f) return;
      selFile = f;
      const fnEl = document.getElementById('vmFileName');
      const nameEl = document.getElementById('vmNameInp');
      const trimBtn = document.getElementById('btnVmTrimPicked');
      if (fnEl) fnEl.textContent = `${f.name}（解析中...）`;
      if (nameEl && !nameEl.value.trim()) nameEl.value = f.name.replace(/\.[^.]+$/, '');
      try {
        const dec = await decodeAudioToPeaks(await f.arrayBuffer(), 64);
        decodedPickedBuf = dec.buffer;
        selDurSec = Number(dec.buffer.duration.toFixed(1));
        if (fnEl) fnEl.textContent = `${f.name}（${selDurSec} 秒${selDurSec > 30 ? ' · 超过30秒建议裁剪' : ''}）`;
        if (trimBtn) trimBtn.style.display = 'inline-flex';
      } catch {
        if (fnEl) fnEl.textContent = f.name;
      }
    };
    if (isCreate && prefillFile) inspectPickedFile(prefillFile);

    if (isCreate) {
      const fInp = document.getElementById('vmFileInp');
      document.getElementById('btnVmPickFile').onclick = () => fInp.click();
      document.getElementById('vmFileBox').onclick = (e) => { if (e.target.id !== 'btnVmTrimPicked') fInp.click(); };
      fInp.onchange = (e) => inspectPickedFile(e.target.files[0]);
      const trimBtn = document.getElementById('btnVmTrimPicked');
      trimBtn.onclick = () => {
        if (!decodedPickedBuf) return;
        openAudioCropper({
          buffer: decodedPickedBuf,
          filename: selFile.name,
          maxSec: Math.min(29.5, decodedPickedBuf.duration),
          onConfirm: async (wavFile) => { await inspectPickedFile(wavFile); },
        });
      };
    }

    root.querySelectorAll('[data-vm-cov]').forEach((b) => (b.onclick = () => {
      selCover = Number(b.dataset.vmCov);
      root.querySelectorAll('[data-vm-cov]').forEach((x) => x.classList.toggle('active', Number(x.dataset.vmCov) === selCover));
    }));

    const tagsInp = document.getElementById('vmTagsInp');
    root.querySelectorAll('[data-vm-tag]').forEach((b) => (b.onclick = () => {
      const tg = b.dataset.vmTag;
      const cur = tagsInp.value.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
      const idx = cur.indexOf(tg);
      if (idx >= 0) cur.splice(idx, 1);
      else cur.push(tg);
      tagsInp.value = cur.join(', ');
      b.classList.toggle('active', idx < 0);
    }));

    document.getElementById('btnVmClose').onclick = closeVoiceModal;
    document.getElementById('btnVmCancel').onclick = closeVoiceModal;
    document.getElementById('voiceModalBackdrop').onclick = (e) => { if (e.target.id === 'voiceModalBackdrop') closeVoiceModal(); };

    document.getElementById('btnVmSave').onclick = async () => {
      const nameVal = document.getElementById('vmNameInp').value.trim();
      const tagsVal = tagsInp.value.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
      const promptVal = document.getElementById('vmPromptInp').value.trim();
      const noteVal = document.getElementById('vmNoteInp').value.trim();
      const pinnedVal = document.getElementById('vmPinChk').checked;

      if (!nameVal) { toast('请填写音色名称'); return; }
      const saveBtn = document.getElementById('btnVmSave');

      if (isCreate) {
        if (!selFile) { toast('请先选择一段参考音频文件'); return; }
        saveBtn.disabled = true;
        saveBtn.textContent = '正在上传...';
        try {
          await createStandaloneVoiceEntry({ file: selFile, name: nameVal, tags: tagsVal, promptText: promptVal, note: noteVal, coverIdx: selCover, pinned: pinnedVal });
          closeVoiceModal();
          toast(`已添加音色「${nameVal}」`);
          renderStage();
        } catch (err) {
          toast(`新建音色失败：${err.message}`);
          saveBtn.disabled = false;
          saveBtn.textContent = '上传并保存音色';
        }
      } else {
        saveVoiceMeta(item.sig, { name: nameVal, tags: tagsVal, promptText: promptVal, note: noteVal, coverIdx: selCover, pinned: pinnedVal });
        closeVoiceModal();
        toast(`已更新音色「${nameVal}」`);
        renderStage();
      }
    };
  }

  async function reuseVaultReferenceInCurrentProject(item) {
    try {
      toast(`正在复用参考音色：${item.displayName || item.filename}`);
      const res = await fetch(artifactDownloadUrl(item.artifactId), { headers: apiHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const file = new File([blob], item.filename, { type: blob.type || 'audio/wav' });
      await handleReferenceUpload(file);
    } catch (err) {
      toast(`复用参考音色失败：${err.message}`);
    }
  }

  async function toggleVaultPreview(item) {
    if (vaultSourceNode) {
      try { vaultSourceNode.stop(); } catch {}
      vaultSourceNode = null;
    }
    if (state.vaultPlayingId === item.artifactId) {
      state.vaultPlayingId = null;
      if (state.page === 'voices' || state.page === 'realtime') renderStage();
      return;
    }
    stopPlayback();
    stopSnippetPlayback();
    stopRefPlayback();
    try {
      const res = await fetch(artifactDownloadUrl(item.artifactId), { headers: apiHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const buf = await audioCtx.decodeAudioData(await res.arrayBuffer());
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(audioCtx.destination);
      src.start(0);
      vaultSourceNode = src;
      state.vaultPlayingId = item.artifactId;
      src.onended = () => {
        if (vaultSourceNode === src) {
          vaultSourceNode = null;
          state.vaultPlayingId = null;
          if (state.page === 'voices' || state.page === 'realtime') renderStage();
        }
      };
      if (state.page === 'voices' || state.page === 'realtime') renderStage();
    } catch (err) {
      toast(`试听失败：${err.message}`);
    }
  }

  // =========================================================================
  // Backend Hydration & Auto-Project Restore + Active Job Resume
  // =========================================================================
  async function syncBackend(silent = false, initialBoot = false) {
    try {
      const sys = await apiFetch('/api/v1/system');
      applySystemResponse(sys);

      const [modelsRes, projectsRes, rtCaps, mixPresetsRes, ttsCaps] = await Promise.all([
        apiFetch('/api/v1/models'),
        apiFetch('/api/v1/projects?page=1&page_size=50'),
        apiFetch('/api/v1/realtime/capabilities').catch(() => null),
        apiFetch('/api/v1/mix/presets').catch(() => null),
        apiFetch('/api/v1/tts/capabilities').catch(() => null),
      ]);
      state.models = modelsRes.items || [];
      state.history = projectsRes.items || [];
      if (rtCaps) {
        state.realtime.caps = rtCaps;
        state.realtime.blockMs = rtCaps.default_block_ms || 180;
        state.realtime.crossfadeMs = rtCaps.default_crossfade_ms || 40;
      }
      const rtModels = state.models.filter((m) => m.engine === 'seedvc' && m.realtime_capable);
      if (rtModels.length && !rtModels.some((m) => m.id === state.realtime.voiceModelId)) {
        state.realtime.voiceModelId = (rtCaps && rtModels.some((m) => m.id === rtCaps.model_id)) ? rtCaps.model_id : rtModels[0].id;
      }
      if (mixPresetsRes?.items?.length) {
        state.mixPresets = mixPresetsRes.items;
        if (mixPresetsRes.controls) state.mixControls = mixPresetsRes.controls;
      }
      if (ttsCaps) {
        state.tts.caps = ttsCaps;
        if (ttsCaps.model_id) state.tts.modelId = ttsCaps.model_id;
      }

      const uvrModels = state.models.filter((m) => m.engine === 'uvr5');
      if (uvrModels.length && !uvrModels.some((m) => m.id === state.sep.model)) state.sep.model = uvrModels[0].id;
      const seedModels = state.models.filter((m) => m.engine === 'seedvc' && m.id !== 'seedvc-realtime');
      if (seedModels.length && !seedModels.some((m) => m.id === state.seedvc.voiceModelId)) state.seedvc.voiceModelId = seedModels[0].id;
      const ttsModels = state.models.filter((m) => m.engine === 'cosyvoice');
      if (ttsModels.length && !ttsModels.some((m) => m.id === state.tts.modelId)) state.tts.modelId = ttsModels[0].id;

      logLine(`已连接后端 ${apiBase()}（${state.system.gpuName}，${state.models.length} 个模型）`);
      if (!silent) toast(`已连接后端：${state.system.gpuName}`);

      // Harvest saved reference audio vault in background
      loadReferenceVault().then(() => {
        if (state.page === 'voices' || (state.page === 'workbench' && state.step === 3) || state.page === 'realtime' || state.page === 'tts') {
          if (state.page === 'workbench') renderWorkbenchInspector();
          else renderStage();
        }
      });

      // On first boot: restore last active project from URL or localStorage + resume active job if any
      if (initialBoot && !state.projectId) {
        const urlPid = new URL(window.location.href).searchParams.get('project');
        const savedPid = urlPid || localStorage.getItem(LS_LAST_PROJ);
        const found = savedPid ? state.history.find((p) => p.id === savedPid) : null;
        if (found) {
          await openProjectFromBackend(found, true);
        }
        resumePendingJobIfAny();
      }
    } catch (err) {
      state.backendLive = false;
      logLine(`连接 ${apiBase()} 失败：${err.message}`);
      if (!silent) toast(`无法连接后端 ${apiBase()}：${err.message}`);
    }
    renderChrome();
    if (!initialBoot) {
      if (state.page === 'workbench') renderWorkbenchAll();
      else renderStage();
    }
    scheduleTelemetryPoll();
  }

  async function resumePendingJobIfAny() {
    try {
      const raw = sessionStorage.getItem(SS_ACTIVE_JOB);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved?.jobId) return;
      const cur = await apiFetch(`/api/v1/jobs/${saved.jobId}`);
      if (cur.status === 'running' || cur.status === 'queued') {
        state.busyStartedAt = saved.startedAt || Date.now();
        startBusy(saved.action, saved.title, cur.message || '已恢复正在运行中的任务...');
        toast(`已自动接续恢复任务：${saved.title}`);
        try {
          await pollJob(saved.jobId, saved.title, saved.action);
          if (saved.projectId) {
            const p = state.history.find((x) => x.id === saved.projectId) || { id: saved.projectId, name: state.projectName };
            await openProjectFromBackend(p, true);
          }
          toast(`${saved.title}已完成！`);
        } catch (err) {
          toast(`任务失败：${err.message}`);
        } finally {
          endBusy();
          renderWorkbenchAll();
        }
      } else {
        saveActiveJobSession(null);
      }
    } catch {
      saveActiveJobSession(null);
    }
  }

  function syncWorkbenchProjectMeta() {
    const inp = document.getElementById('topProjInput');
    if (inp && inp.value !== state.projectName) inp.value = state.projectName;
    const tag = document.getElementById('topFormatTag');
    if (tag) {
      tag.textContent = state.artifacts.source
        ? `${state.sourceMeta.sampleRate} · ${state.sourceMeta.channels}`
        : '等待导入原唱';
    }
  }

  function resetProject(name = '未命名歌曲项目') {
    stopPlayback();
    stopSnippetPlayback();
    stopMixPreviewPlayback();
    stopRefPlayback();
    state.projectId = null;
    persistCurrentProject(null);
    state.projectName = name;
    syncWorkbenchProjectMeta();
    state.step = 1;
    state.completedMax = 0;
    state.timelineZoom = 1;
    state.artifacts = { source: null, vocals: null, instrumental: null, reference: null, preview: null, converted_vocal: null, mix: null };
    state.audioData = {
      source: { buffer: null, peaks: null },
      vocals: { buffer: null, peaks: null },
      inst: { buffer: null, peaks: null },
      converted: { buffer: null, peaks: null },
      mix: { buffer: null, peaks: null },
      preview: { buffer: null, peaks: null },
      mix_preview: { buffer: null, peaks: null },
      reference: { buffer: null, peaks: null },
    };
    state.sourceMeta = { name: '', durationSec: 0, sampleRate: '--', channels: '--', sizeMb: '--' };
    state.seedvc.refName = '';
    state.seedvc.refDurationSec = 0;
    state.seedvc.refSampleRate = '--';
    state.seedvc.refSizeKb = 0;
    state.snippet = { startSec: 0, lengthSec: 15, ready: false, dirty: false, ab: 'converted', playing: false, progress: 0 };
    state.mixPreview = { startSec: 0, lengthSec: 15, ready: false, dirty: false, ab: 'optimized', playing: false, progress: 0, artifactId: null, presetName: '自然融合', segmentStartMs: 0, segmentEndMs: 15000 };
    state.sepDirty = false;
    state.convDirty = false;
    state.playProgress = 0;
    for (const k of Object.keys(state.tracks)) state.tracks[k] = { solo: false, mute: false };
    state.job = { status: 'idle', progress: 0, message: '等待导入原唱音频', errorCode: null, errorMessage: null, elapsed: 0 };
    updateTransportUI();
    if (state.page === 'workbench') renderWorkbenchAll();
    else renderStage();
  }

  async function ensureBackendProject() {
    if (state.projectId) return state.projectId;
    const proj = await apiFetch('/api/v1/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: state.projectName.trim() || '未命名歌曲项目', mode: 'song_conversion' }),
    });
    state.projectId = proj.id;
    persistCurrentProject(proj.id);
    logLine(`已创建项目：${proj.name} (${proj.id.slice(0, 8)})`);
    return proj.id;
  }

  async function refreshProjectList() {
    if (!state.backendLive) return;
    try {
      const res = await apiFetch('/api/v1/projects?page=1&page_size=50');
      state.history = res.items || [];
    } catch {}
  }

  async function openProjectFromBackend(project, quiet = false) {
    stopPlayback();
    stopSnippetPlayback();
    stopMixPreviewPlayback();
    stopRefPlayback();
    state.projectId = project.id;
    persistCurrentProject(project.id);
    state.projectName = project.name;
    syncWorkbenchProjectMeta();
    state.page = 'workbench';
    syncRail();
    if (!quiet) toast(`正在恢复项目「${project.name}」...`);

    try {
      const res = await apiFetch(`/api/v1/projects/${project.id}/artifacts`);
      const items = res.items || [];
      const latest = {};
      for (const a of items) latest[a.kind] = a;

      state.artifacts = {
        source: latest.source || null,
        vocals: latest.vocals || null,
        instrumental: latest.instrumental || null,
        reference: latest.reference || null,
        preview: latest.preview || null,
        converted_vocal: latest.converted_vocal || null,
        mix: latest.mix || null,
      };
      state.audioData = {
        source: { buffer: null, peaks: null },
        vocals: { buffer: null, peaks: null },
        inst: { buffer: null, peaks: null },
        converted: { buffer: null, peaks: null },
        mix: { buffer: null, peaks: null },
        preview: { buffer: null, peaks: null },
        mix_preview: { buffer: null, peaks: null },
        reference: { buffer: null, peaks: null },
      };
      state.mixPreview.ready = false;
      state.mixPreview.dirty = false;
      state.mixPreview.artifactId = null;
      for (const k of Object.keys(state.tracks)) state.tracks[k] = { solo: false, mute: false };

      if (state.artifacts.source) {
        const s = state.artifacts.source;
        state.sourceMeta = {
          name: s.filename,
          durationSec: s.duration_ms ? s.duration_ms / 1000 : 0,
          sampleRate: s.sample_rate ? `${(s.sample_rate / 1000).toFixed(1)} kHz` : '--',
          channels: s.channels === 2 ? '立体声' : s.channels === 1 ? '单声道' : '--',
          sizeMb: s.size_bytes ? `${(s.size_bytes / 1024 / 1024).toFixed(1)} MB` : '--',
        };
        state.completedMax = 1;
        syncWorkbenchProjectMeta();
        if (state.sourceMeta.durationSec > 0) {
          state.snippet.startSec = Math.min(Math.max(0, Math.floor(state.sourceMeta.durationSec * 0.2)), Math.max(0, Math.floor(state.sourceMeta.durationSec - state.snippet.lengthSec)));
          state.mixPreview.startSec = state.snippet.startSec;
        }
      }
      if (state.artifacts.reference) {
        const r = state.artifacts.reference;
        state.seedvc.refName = r.filename;
        state.seedvc.refDurationSec = r.duration_ms ? Number((r.duration_ms / 1000).toFixed(1)) : 0;
        state.seedvc.refSampleRate = r.sample_rate ? `${(r.sample_rate / 1000).toFixed(1)} kHz` : '--';
        state.seedvc.refSizeKb = r.size_bytes ? Math.round(r.size_bytes / 1024) : 0;
      }
      if (state.artifacts.vocals && state.artifacts.instrumental) {
        state.completedMax = Math.max(state.completedMax, 2);
        state.tracks.source.mute = true;
      }
      if (state.artifacts.converted_vocal) {
        state.completedMax = Math.max(state.completedMax, 4);
        applyMonitoringPreset('converted');
      }
      if (state.artifacts.mix) {
        state.completedMax = 5;
        for (const k of ['source', 'vocals', 'inst', 'converted']) {
          state.tracks[k].solo = false;
          state.tracks[k].mute = true;
        }
        state.tracks.mix.mute = false;
      }
      if (state.artifacts.preview) state.snippet.ready = true;

      state.step = state.artifacts.mix ? 5 : state.artifacts.converted_vocal ? 4 : state.artifacts.vocals ? 3 : 1;
      state.playProgress = 0;
      renderStage();

      const tasks = [];
      if (state.artifacts.source) tasks.push(fetchAndDecodeArtifact(state.artifacts.source.id, 'source').then((d) => {
        if (!state.sourceMeta.durationSec) state.sourceMeta.durationSec = d.buffer.duration;
      }));
      if (state.artifacts.vocals) tasks.push(fetchAndDecodeArtifact(state.artifacts.vocals.id, 'vocals'));
      if (state.artifacts.instrumental) tasks.push(fetchAndDecodeArtifact(state.artifacts.instrumental.id, 'inst'));
      if (state.artifacts.converted_vocal) tasks.push(fetchAndDecodeArtifact(state.artifacts.converted_vocal.id, 'converted'));
      if (state.artifacts.mix) tasks.push(fetchAndDecodeArtifact(state.artifacts.mix.id, 'mix'));
      if (state.artifacts.reference) tasks.push(fetchAndDecodeArtifact(state.artifacts.reference.id, 'reference', 96));
      if (state.artifacts.preview) tasks.push(fetchAndDecodeArtifact(state.artifacts.preview.id, 'preview', 96));
      await Promise.allSettled(tasks);

      if (!state.snippet.startSec && state.sourceMeta.durationSec > 0) {
        state.snippet.startSec = Math.min(Math.max(0, Math.floor(state.sourceMeta.durationSec * 0.2)), Math.max(0, Math.floor(state.sourceMeta.durationSec - state.snippet.lengthSec)));
      }
      if (!state.mixPreview.startSec && state.sourceMeta.durationSec > 0) {
        state.mixPreview.startSec = state.snippet.startSec;
      }
      state.job = { status: 'completed', progress: 100, message: `已恢复项目（${items.length} 个音频产物）`, errorCode: null, errorMessage: null, elapsed: 0 };
      updateSnippetRangeLabelInPlace();
      updateMixPreviewRangeLabelInPlace();
      drawTimelineCanvases();
      drawRefMiniWave();
      renderEngineBox();
      updateTransportUI();
    } catch (err) {
      toast(`加载项目失败：${err.message}`);
    }
  }

  // =========================================================================
  // Multi-Track Web Audio Playback (Zero-Flicker Solo / Mute / Loop / Scrub)
  // =========================================================================
  function dbToLinear(db) {
    return Math.pow(10, db / 20);
  }

  function effectiveTrackGain(key) {
    const lanes = getActiveLanes();
    const anySolo = lanes.some((l) => state.tracks[l.key]?.solo);
    const tr = state.tracks[key] || { solo: false, mute: false };
    if (anySolo) {
      if (!tr.solo) return 0;
    } else if (tr.mute) {
      return 0;
    }
    const autoBal = isLiveOptimizationActive() && state.mix.autoBalance;
    if (key === 'vocals' || key === 'converted') {
      return dbToLinear(state.mix.vocalDb) * (autoBal ? liveMixCache.vocalAutoScale : 1);
    }
    if (key === 'inst') {
      return dbToLinear(state.mix.instDb) * (autoBal ? liveMixCache.instAutoScale : 1);
    }
    return 1;
  }

  function applyMonitoringPreset(preset) {
    state.abMode = preset;
    for (const k of ['source', 'vocals', 'inst', 'converted', 'mix']) {
      state.tracks[k].solo = false;
      state.tracks[k].mute = true;
    }
    if (preset === 'source') {
      state.tracks.source.mute = false;
      state.tracks.source.solo = true;
    } else if (preset === 'original') {
      state.tracks.vocals.mute = false;
      state.tracks.vocals.solo = true;
    } else if (preset === 'converted') {
      state.tracks.converted.mute = false;
      state.tracks.converted.solo = true;
    } else if (preset === 'mix_preview') {
      state.tracks.converted.mute = false;
      state.tracks.inst.mute = false;
    }
    applyLiveTrackGains();
  }

  function syncTrackLaneStates() {
    const lanes = getActiveLanes();
    const anySolo = lanes.some((l) => state.tracks[l.key]?.solo);
    document.querySelectorAll('.track-lane[data-lane]').forEach((el) => {
      const key = el.dataset.lane;
      const tr = state.tracks[key] || { solo: false, mute: false };
      const muted = anySolo ? !tr.solo : tr.mute;
      el.classList.toggle('muted', muted);
      const sBtn = el.querySelector('[data-solo]');
      const mBtn = el.querySelector('[data-mute]');
      if (sBtn) sBtn.classList.toggle('solo-on', Boolean(tr.solo));
      if (mBtn) mBtn.classList.toggle('mute-on', Boolean(tr.mute));
    });

    const abLabelMap = {
      source: '原唱母带',
      original: 'A · 原始人声干声',
      converted: 'B · 变声人声干声',
      mix_preview: '变声人声 + 纯净伴奏',
    };
    document.querySelectorAll('[data-ab]').forEach((b) => b.classList.toggle('active', b.dataset.ab === state.abMode));
    const abLbl = document.getElementById('abCurrentModeLabel');
    if (abLbl) abLbl.textContent = abLabelMap[state.abMode] || '自定义音轨组合';
    updateTransportUI();
  }

  function applyLiveTrackGains() {
    for (const node of activeNodes) {
      try {
        node.gain.gain.setTargetAtTime(effectiveTrackGain(node.key), audioCtx.currentTime, 0.02);
      } catch {}
    }
  }

  function syncGainControls(which, val) {
    const vCfg = state.mixControls.vocal_gain_db || { min: -24, max: 24 };
    const iCfg = state.mixControls.instrumental_gain_db || { min: -24, max: 24 };
    if (which === 'vocal') {
      state.mix.vocalDb = val;
      const r = document.getElementById('rngVocDb');
      const l = document.getElementById('lblVocDb');
      if (r) r.value = String(val);
      if (l) l.textContent = `${val > 0 ? '+' : ''}${val.toFixed(1)} dB`;
      updateKnobVisual('mVoc', val, vCfg.min, vCfg.max, (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`);
    } else {
      state.mix.instDb = val;
      const r = document.getElementById('rngInstDb');
      const l = document.getElementById('lblInstDb');
      if (r) r.value = String(val);
      if (l) l.textContent = `${val > 0 ? '+' : ''}${val.toFixed(1)} dB`;
      updateKnobVisual('mInst', val, iCfg.min, iCfg.max, (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`);
    }
    state.mixPreview.dirty = true;
    ensureLiveMixMonitoring();
    applyLiveMixDSP();
  }

  function stopPlayback() {
    for (const n of activeNodes) {
      try { n.src.stop(); } catch {}
    }
    activeNodes = [];
    liveDspNodes = { clarityGains: [], room1Gains: [], room2Gains: [], instDuckGain: null };
    clearInterval(playTimer);
    playTimer = null;
    state.playing = false;
    updateTransportUI();
    paintMeters(0.04, 0.04);
  }

  function togglePlayback() {
    if (state.playing) {
      stopPlayback();
      return;
    }
    stopSnippetPlayback();
    stopMixPreviewPlayback();
    stopRefPlayback();

    const dur = state.sourceMeta.durationSec || state.audioData.source.buffer?.duration || 0;
    if (dur <= 0) {
      toast('请先在第 01 步导入原唱音频');
      return;
    }

    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    if (!liveMixCache.vocalActivity && (state.audioData.converted.buffer || state.audioData.vocals.buffer)) {
      recomputeLiveMixAnalysis();
    }

    masterGainNode = audioCtx.createGain();
    masterGainNode.gain.value = state.masterVolume;
    masterAnalyser = audioCtx.createAnalyser();
    masterAnalyser.fftSize = 256;
    masterGainNode.connect(masterAnalyser);
    masterAnalyser.connect(audioCtx.destination);

    const offsetSec = Math.max(0, Math.min(dur - 0.05, state.playProgress * dur));
    playStartOffsetSec = offsetSec;
    playStartCtxTime = audioCtx.currentTime;
    liveDspNodes = { clarityGains: [], room1Gains: [], room2Gains: [], instDuckGain: null };

    let startedAny = false;
    for (const key of ['source', 'vocals', 'inst', 'converted', 'mix']) {
      const buf = state.audioData[key]?.buffer;
      if (!buf || offsetSec >= buf.duration) continue;
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      const gain = audioCtx.createGain();
      gain.gain.value = effectiveTrackGain(key);
      src.connect(gain);

      if (key === 'vocals' || key === 'converted') {
        // Real-time DSP chain mirroring backend AudioMixer (_add_clarity + _add_room_reflections)
        gain.connect(masterGainNode);

        const hp = audioCtx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 1800;
        hp.Q.value = 0.707;
        const cGain = audioCtx.createGain();
        cGain.gain.value = 0;
        gain.connect(hp);
        hp.connect(cGain);
        cGain.connect(masterGainNode);
        liveDspNodes.clarityGains.push(cGain);

        const d1 = audioCtx.createDelay(0.1);
        d1.delayTime.value = 0.017;
        const r1 = audioCtx.createGain();
        r1.gain.value = 0;
        gain.connect(d1);
        d1.connect(r1);
        r1.connect(masterGainNode);
        liveDspNodes.room1Gains.push(r1);

        const d2 = audioCtx.createDelay(0.1);
        d2.delayTime.value = 0.031;
        const r2 = audioCtx.createGain();
        r2.gain.value = 0;
        gain.connect(d2);
        d2.connect(r2);
        r2.connect(masterGainNode);
        liveDspNodes.room2Gains.push(r2);
      } else if (key === 'inst') {
        // Real-time envelope-driven music ducking mirroring AudioMixer._duck_music
        const duckGain = audioCtx.createGain();
        duckGain.gain.value = 1;
        gain.connect(duckGain);
        duckGain.connect(masterGainNode);
        liveDspNodes.instDuckGain = duckGain;
      } else {
        gain.connect(masterGainNode);
      }

      src.start(0, offsetSec);
      activeNodes.push({ key, src, gain });
      startedAny = true;
    }

    if (!startedAny) {
      toast('音频缓冲尚未解码完成，请稍候');
      return;
    }

    applyLiveMixDSP(offsetSec);
    state.playing = true;
    updateTransportUI();

    const freqData = new Uint8Array(masterAnalyser.frequencyBinCount);
    playTimer = setInterval(() => {
      const curSec = playStartOffsetSec + (audioCtx.currentTime - playStartCtxTime);
      const loopEnd = state.loopEnabled && state.step === 3
        ? Math.min(dur, state.snippet.startSec + state.snippet.lengthSec)
        : dur;
      const loopStart = state.loopEnabled && state.step === 3
        ? state.snippet.startSec
        : 0;

      if (curSec >= loopEnd) {
        if (state.loopEnabled) {
          state.playProgress = loopStart / dur;
          stopPlayback();
          togglePlayback();
          return;
        }
        state.playProgress = 0;
        stopPlayback();
        drawTimelineCanvases();
        return;
      }
      if (!isScrubbing) {
        state.playProgress = curSec / dur;
        updateTransportUI();
      }
      if (isLiveOptimizationActive() && liveDspNodes.instDuckGain && state.mix.musicDucking && state.mix.duckingDb > 0 && liveMixCache.vocalActivity) {
        const idx = Math.max(0, Math.min(liveMixCache.vocalActivity.length - 1, Math.floor(curSec / (liveMixCache.blockSec || 0.01))));
        const act = liveMixCache.vocalActivity[idx] || 0;
        const duckLin = Math.pow(10, (-state.mix.duckingDb * act) / 20);
        try { liveDspNodes.instDuckGain.gain.setTargetAtTime(duckLin, audioCtx.currentTime, 0.018); } catch {}
      }
      masterAnalyser.getByteFrequencyData(freqData);
      let sum = 0;
      for (let i = 0; i < freqData.length; i++) sum += freqData[i];
      const lv = Math.min(0.96, (sum / (freqData.length * 255)) * 2.4 + 0.04);
      drawTimelineCanvases();
      paintMeters(lv, Math.min(0.96, lv * (0.94 + Math.random() * 0.12)));
    }, 38);
  }

  function seekBySeconds(deltaSec) {
    const dur = state.sourceMeta.durationSec || 0;
    if (!dur) return;
    const nextSec = Math.max(0, Math.min(dur - 0.1, state.playProgress * dur + deltaSec));
    state.playProgress = nextSec / dur;
    if (state.playing) {
      stopPlayback();
      togglePlayback();
    } else {
      drawTimelineCanvases();
      updateTransportUI();
    }
  }

  function updateTransportUI() {
    const playBtn = document.getElementById('btnPlayPause');
    const loopBtn = document.getElementById('btnLoop');
    const curEl = document.getElementById('playerCurTime');
    const totEl = document.getElementById('playerTotTime');
    const scrubEl = document.getElementById('playerScrub');
    const titleEl = document.getElementById('dockTrackTitle');
    const hintEl = document.getElementById('dockMonitorHint');
    const dur = state.sourceMeta.durationSec || 0;

    if (playBtn) {
      playBtn.classList.toggle('playing', state.playing);
      playBtn.innerHTML = state.playing ? ICONS.pause : ICONS.play;
    }
    if (loopBtn) loopBtn.classList.toggle('loop-on', state.loopEnabled);
    if (curEl) curEl.textContent = fmtTime(state.playProgress * dur, true);
    if (totEl) totEl.textContent = fmtTime(dur, true);
    if (scrubEl && !isScrubbing) scrubEl.value = String(Math.round(state.playProgress * 1000));
    if (titleEl) titleEl.textContent = state.sourceMeta.name || state.projectName || '未载入音频';
    if (hintEl) {
      const lanes = getActiveLanes();
      if (!lanes.length) {
        hintEl.textContent = '等待导入原唱音频';
      } else {
        const anySolo = lanes.some((l) => state.tracks[l.key]?.solo);
        const audibleLanes = lanes.filter((l) => (anySolo ? state.tracks[l.key]?.solo : !state.tracks[l.key]?.mute));
        const audible = audibleLanes.map((l) => l.title);
        const liveOptTag =
          isLiveOptimizationActive() && audibleLanes.some((l) => l.key === 'converted' || l.key === 'vocals' || l.key === 'inst')
            ? ' · 实时优化中'
            : '';
        const loopTag = state.loopEnabled ? ' · 循环中' : '';
        hintEl.textContent = (audible.length ? `监听中：${audible.join(' + ')}` : '全部音轨已静音') + liveOptTag + loopTag;
      }
    }
  }

  function paintMeters(l, r) {
    const ml = document.getElementById('miniMeterL');
    const mr = document.getElementById('miniMeterR');
    if (ml) { ml.style.width = `${Math.round(l * 100)}%`; ml.style.background = l > 0.86 ? 'var(--red)' : l > 0.7 ? 'var(--tungsten)' : '#c8c8d2'; }
    if (mr) { mr.style.width = `${Math.round(r * 100)}%`; mr.style.background = r > 0.86 ? 'var(--red)' : r > 0.7 ? 'var(--tungsten)' : '#c8c8d2'; }
    document.querySelectorAll('[data-db-col]').forEach((col) => {
      const val = col.dataset.dbCol === 'L' ? l : r;
      const segs = col.children;
      for (let i = 0; i < segs.length; i++) {
        const th = (i + 1) / segs.length;
        const on = val >= th;
        segs[i].style.background = !on ? '#191920' : th > 0.88 ? '#e06c75' : th > 0.72 ? '#d99b43' : '#88c0a8';
      }
    });
  }

  // =========================================================================
  // Backend Workflow Actions (Upload, Separation, Reference, Preview, Convert, Mix)
  // =========================================================================
  async function handleSourceUpload(file) {
    if (!file) return;
    stopPlayback();
    const baseName = file.name.replace(/\.[^.]+$/, '');
    if (!state.projectId || state.projectName === '未命名歌曲项目') {
      state.projectName = baseName;
      syncWorkbenchProjectMeta();
    }

    startBusy('upload_source', '上传并解析原唱音频', `正在解码波形并上传 ${file.name}...`);
    try {
      const decoded = await decodeAudioToPeaks(await file.arrayBuffer(), 280);
      state.audioData.source = decoded;
      state.sourceMeta = {
        name: file.name,
        durationSec: decoded.buffer.duration,
        sampleRate: `${(decoded.buffer.sampleRate / 1000).toFixed(1)} kHz`,
        channels: decoded.buffer.numberOfChannels === 2 ? '立体声' : '单声道',
        sizeMb: `${(file.size / 1024 / 1024).toFixed(1)} MB`,
      };
    } catch {
      state.sourceMeta = { name: file.name, durationSec: 0, sampleRate: '--', channels: '--', sizeMb: `${(file.size / 1024 / 1024).toFixed(1)} MB` };
    }

    state.artifacts.vocals = null;
    state.artifacts.instrumental = null;
    state.artifacts.preview = null;
    state.artifacts.converted_vocal = null;
    state.artifacts.mix = null;
    for (const k of ['vocals', 'inst', 'converted', 'mix', 'preview', 'mix_preview']) state.audioData[k] = { buffer: null, peaks: null };
    state.snippet.ready = false;
    state.mixPreview.ready = false;
    state.mixPreview.artifactId = null;
    state.snippet.startSec = Math.min(45, Math.max(0, Math.floor((state.sourceMeta.durationSec || 30) * 0.2)));
    state.mixPreview.startSec = state.snippet.startSec;
    state.tracks.source = { solo: false, mute: false };
    state.sepDirty = false;
    state.convDirty = false;
    state.playProgress = 0;

    if (state.backendLive) {
      try {
        const pid = await ensureBackendProject();
        const form = new FormData();
        form.append('file', file);
        const art = await apiFetch(`/api/v1/projects/${pid}/source`, { method: 'POST', body: form });
        state.artifacts.source = art;
        if (art.duration_ms) state.sourceMeta.durationSec = art.duration_ms / 1000;
        if (art.sample_rate) state.sourceMeta.sampleRate = `${(art.sample_rate / 1000).toFixed(1)} kHz`;
        if (art.channels) state.sourceMeta.channels = art.channels === 2 ? '立体声' : '单声道';
        state.completedMax = 1;
        state.job = { status: 'completed', progress: 100, message: `原唱已上传（${art.filename}）`, errorCode: null, errorMessage: null, elapsed: 0.3 };
        logLine(`[上传成功] source=${art.id.slice(0, 8)}`);
        toast('原唱上传成功，可进入第 02 步分离人声');
        refreshProjectList();
      } catch (err) {
        state.job = { status: 'failed', progress: 0, message: '原唱上传失败', errorCode: 'UPLOAD_FAILED', errorMessage: err.message, elapsed: 0 };
        toast(`原唱上传失败：${err.message}`);
      }
    } else {
      state.artifacts.source = { id: 'local_source', filename: file.name, kind: 'source' };
      state.completedMax = 1;
      toast('离线模式已解码波形');
    }

    syncWorkbenchProjectMeta();
    endBusy();
    updateTransportUI();
    renderWorkbenchAll();
  }

  async function handleSeparation() {
    if (!state.artifacts.source || !state.backendLive || !state.projectId) {
      toast('请先连接后端并上传原唱音频');
      return;
    }
    stopPlayback();
    startBusy('separation', 'UVR5 人声与伴奏分离', '正在提交分离任务至本地 GPU...');
    try {
      const job = await apiFetch(`/api/v1/projects/${state.projectId}/separation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model_id: state.sep.model, preset: state.sep.preset, denoise: state.sep.denoise, dereverb: state.sep.dereverb }),
      });
      const finished = await pollJob(job.id, 'UVR5 人声与伴奏分离', 'separation');
      const vId = finished.metrics?.vocals_artifact_id;
      const iId = finished.metrics?.instrumental_artifact_id;
      const items = (await apiFetch(`/api/v1/projects/${state.projectId}/artifacts`)).items || [];
      state.artifacts.vocals = items.find((a) => a.id === vId) || items.filter((a) => a.kind === 'vocals').pop() || null;
      state.artifacts.instrumental = items.find((a) => a.id === iId) || items.filter((a) => a.kind === 'instrumental').pop() || null;

      state.job.message = '分离完成，正在解码人声与伴奏波形...';
      updateActiveJobBanner();
      await Promise.all([
        state.artifacts.vocals ? fetchAndDecodeArtifact(state.artifacts.vocals.id, 'vocals') : Promise.resolve(),
        state.artifacts.instrumental ? fetchAndDecodeArtifact(state.artifacts.instrumental.id, 'inst') : Promise.resolve(),
      ]);

      state.completedMax = Math.max(state.completedMax, 2);
      state.sepDirty = false;
      state.tracks.source = { solo: false, mute: true };
      state.tracks.vocals = { solo: false, mute: false };
      state.tracks.inst = { solo: false, mute: false };
      state.step = 3;
      refreshProjectList();
      toast('人声干声与纯净伴奏已就绪！');
    } catch (err) {
      toast(`人声分离失败：${err.message}`);
    } finally {
      endBusy();
      renderWorkbenchAll();
    }
  }

  async function handleReferenceUpload(file) {
    if (!file) return;
    stopRefPlayback();
    startBusy('upload_ref', '上传目标参考样本', `正在解析并上传 ${file.name}...`);
    try {
      const decoded = await decodeAudioToPeaks(await file.arrayBuffer(), 96);
      state.audioData.reference = decoded;
      state.seedvc.refName = file.name;
      state.seedvc.refDurationSec = Number(decoded.buffer.duration.toFixed(1));
      state.seedvc.refSampleRate = `${(decoded.buffer.sampleRate / 1000).toFixed(1)} kHz`;
      state.seedvc.refSizeKb = Math.max(1, Math.round(file.size / 1024));
    } catch {
      state.seedvc.refName = file.name;
      state.seedvc.refSizeKb = Math.max(1, Math.round(file.size / 1024));
    }

    if (state.backendLive) {
      try {
        const pid = await ensureBackendProject();
        const form = new FormData();
        form.append('file', file);
        const art = await apiFetch(`/api/v1/projects/${pid}/reference`, { method: 'POST', body: form });
        state.artifacts.reference = art;
        if (art.duration_ms) state.seedvc.refDurationSec = Number((art.duration_ms / 1000).toFixed(1));
        if (art.sample_rate) state.seedvc.refSampleRate = `${(art.sample_rate / 1000).toFixed(1)} kHz`;
        state.realtime.referenceArtifactId = art.id;
        logLine(`[参考上传] reference=${art.id.slice(0, 8)}`);
        toast(`参考音频已上传（${state.seedvc.refDurationSec} 秒）`);
        refreshProjectList().then(loadReferenceVault);
      } catch (err) {
        toast(`参考音频上传失败：${err.message}`);
      }
    }
    state.convDirty = true;
    state.snippet.dirty = true;
    endBusy();
    if (state.page === 'workbench') {
      renderWorkbenchBanner();
      renderWorkbenchInspector();
      renderEngineBox();
    } else {
      renderStage();
    }
  }

  async function handleSnippetPreview() {
    if (!state.backendLive || !state.projectId || !state.artifacts.vocals || !state.artifacts.reference) {
      toast('请先完成人声分离并上传参考样本');
      return;
    }
    stopPlayback();
    stopSnippetPlayback();

    const maxMs = Math.round(state.artifacts.vocals.duration_ms || state.sourceMeta.durationSec * 1000 || 15000);
    let startMs = Math.max(0, Math.round(state.snippet.startSec * 1000));
    let endMs = Math.min(maxMs, startMs + state.snippet.lengthSec * 1000);
    if (endMs <= startMs + 500) {
      startMs = 0;
      endMs = Math.min(maxMs, state.snippet.lengthSec * 1000);
    }

    startBusy('preview', `Seed-VC 片段试听（${state.snippet.lengthSec} 秒）`, `正在截取 ${fmtTime(startMs / 1000)}–${fmtTime(endMs / 1000)} 并启动 GPU 推理...`);
    let ok = false;
    try {
      const job = await apiFetch(`/api/v1/projects/${state.projectId}/conversion/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          engine: 'seedvc',
          vocal_artifact_id: state.artifacts.vocals.id,
          voice_model_id: state.seedvc.voiceModelId,
          reference_artifact_id: state.artifacts.reference.id,
          pitch_shift: state.seedvc.pitch,
          diffusion_steps: state.seedvc.steps,
          length_adjust: state.seedvc.length,
          inference_cfg_rate: state.seedvc.cfgRate,
          f0_condition: state.seedvc.voiceModelId === 'seedvc-base-f0',
          auto_f0_adjust: state.seedvc.autoF0,
          segment_start_ms: startMs,
          segment_end_ms: endMs,
        }),
      });
      const finished = await pollJob(job.id, `Seed-VC 片段试听（${state.snippet.lengthSec} 秒）`, 'preview');
      const previewId = finished.metrics?.preview_artifact_id;
      if (!previewId) throw new Error('后端未返回 preview_artifact_id');
      state.artifacts.preview = {
        id: previewId,
        kind: 'preview',
        segment_start_ms: finished.metrics?.segment_start_ms ?? startMs,
        segment_end_ms: finished.metrics?.segment_end_ms ?? endMs,
      };
      await fetchAndDecodeArtifact(previewId, 'preview', 96);
      state.snippet.ready = true;
      state.snippet.dirty = false;
      state.snippet.ab = 'converted';
      ok = true;
      toast('真实变声试听片段已生成！');
    } catch (err) {
      toast(`片段试听失败：${err.message}`);
    } finally {
      endBusy();
      renderWorkbenchAll();
      if (ok) toggleSnippetPlayback();
    }
  }

  async function handleFullConversion() {
    if (!state.backendLive || !state.projectId || !state.artifacts.vocals || !state.artifacts.reference) {
      toast('请先完成人声分离并上传参考样本');
      return;
    }
    stopPlayback();
    stopSnippetPlayback();
    startBusy('conversion', 'Seed-VC 整首人声变换', '正在加载 Seed-VC 权重并执行整首 GPU 推理...');
    try {
      const job = await apiFetch(`/api/v1/projects/${state.projectId}/conversion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          engine: 'seedvc',
          vocal_artifact_id: state.artifacts.vocals.id,
          voice_model_id: state.seedvc.voiceModelId,
          reference_artifact_id: state.artifacts.reference.id,
          pitch_shift: state.seedvc.pitch,
          diffusion_steps: state.seedvc.steps,
          length_adjust: state.seedvc.length,
          inference_cfg_rate: state.seedvc.cfgRate,
          f0_condition: state.seedvc.voiceModelId === 'seedvc-base-f0',
          auto_f0_adjust: state.seedvc.autoF0,
        }),
      });
      const finished = await pollJob(job.id, 'Seed-VC 整首人声变换', 'conversion');
      const convId = finished.metrics?.converted_vocal_artifact_id;
      const items = (await apiFetch(`/api/v1/projects/${state.projectId}/artifacts`)).items || [];
      state.artifacts.converted_vocal = items.find((a) => a.id === convId) || { id: convId, kind: 'converted_vocal', filename: 'converted_vocal.wav' };

      state.job.message = '推理完成，正在解码变声人声波形...';
      updateActiveJobBanner();
      await fetchAndDecodeArtifact(state.artifacts.converted_vocal.id, 'converted');
      state.completedMax = Math.max(state.completedMax, 4);
      state.convDirty = false;
      applyMonitoringPreset('converted');
      state.step = 4;
      refreshProjectList();
      toast('整首变声人声已生成！');
    } catch (err) {
      toast(`整首变换失败：${err.message}`);
    } finally {
      endBusy();
      renderWorkbenchAll();
    }
  }

  function buildMixRequestPayload(vocalArt) {
    return {
      vocal_artifact_id: vocalArt.id,
      instrumental_artifact_id: state.artifacts.instrumental.id,
      preset: state.mix.preset,
      vocal_gain_db: state.mix.vocalDb,
      instrumental_gain_db: state.mix.instDb,
      auto_balance: state.mix.autoBalance,
      music_ducking: state.mix.musicDucking,
      ducking_db: state.mix.duckingDb,
      clarity: state.mix.clarity,
      naturalness: state.mix.naturalness,
      fade_in_ms: state.mix.fadeIn,
      fade_out_ms: state.mix.fadeOut,
      auto_loudness: state.mix.autoLoud,
      format: state.mix.format,
      sample_rate: state.mix.sr,
    };
  }

  function applyMixPreset(presetId) {
    const found = state.mixPresets.find((p) => p.id === presetId);
    if (!found) return;
    state.mix.preset = found.id;
    const d = found.defaults || {};
    state.mix.autoBalance = Boolean(d.auto_balance);
    state.mix.musicDucking = Boolean(d.music_ducking);
    state.mix.duckingDb = typeof d.ducking_db === 'number' ? d.ducking_db : 0.0;
    state.mix.clarity = typeof d.clarity === 'number' ? d.clarity : 0.0;
    state.mix.naturalness = typeof d.naturalness === 'number' ? d.naturalness : 0.0;
    state.mix.liveOptimize = true;
    state.mixPreview.dirty = true;
    ensureLiveMixMonitoring();
    applyLiveMixDSP();
    renderWorkbenchInspector();
  }

  async function handleMixPreview() {
    const vocalArt = state.artifacts.converted_vocal || state.artifacts.vocals;
    if (!state.backendLive || !state.projectId || !vocalArt || !state.artifacts.instrumental) {
      toast('请先完成人声与伴奏准备');
      return;
    }
    stopPlayback();
    stopSnippetPlayback();
    stopMixPreviewPlayback();

    const maxMs = Math.round(
      state.artifacts.instrumental.duration_ms ||
      vocalArt.duration_ms ||
      state.sourceMeta.durationSec * 1000 ||
      15000
    );
    let startMs = Math.max(0, Math.round(state.mixPreview.startSec * 1000));
    let endMs = Math.min(maxMs, startMs + Math.min(60, state.mixPreview.lengthSec) * 1000);
    if (endMs <= startMs + 1000) {
      startMs = 0;
      endMs = Math.min(maxMs, Math.min(60, state.mixPreview.lengthSec) * 1000);
    }

    const presetObj = state.mixPresets.find((p) => p.id === state.mix.preset);
    const presetName = presetObj ? presetObj.name : state.mix.preset;

    startBusy(
      'mix_preview',
      `混音片段试听（${presetName} · ${Math.round((endMs - startMs) / 1000)} 秒）`,
      `正在截取 ${fmtTime(startMs / 1000)}–${fmtTime(endMs / 1000)} 执行人声优化混音...`
    );
    let ok = false;
    try {
      const job = await apiFetch(`/api/v1/projects/${state.projectId}/mix/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...buildMixRequestPayload(vocalArt),
          segment_start_ms: startMs,
          segment_end_ms: endMs,
        }),
      });
      const finished = await pollJob(job.id, `混音片段试听（${presetName}）`, 'mix_preview');
      const mixId = finished.metrics?.mix_artifact_id;
      if (!mixId) throw new Error('后端未返回 mix_artifact_id');
      await fetchAndDecodeArtifact(mixId, 'mix_preview', 96);
      state.mixPreview.artifactId = mixId;
      state.mixPreview.presetName = presetName;
      state.mixPreview.segmentStartMs = startMs;
      state.mixPreview.segmentEndMs = endMs;
      state.mixPreview.ready = true;
      state.mixPreview.dirty = false;
      state.mixPreview.ab = 'optimized';
      ok = true;
      toast(`混音试听片段已就绪（${presetName}）`);
    } catch (err) {
      toast(`混音试听失败：${err.message}`);
    } finally {
      endBusy();
      renderWorkbenchAll();
      if (ok) toggleMixPreviewPlayback();
    }
  }

  async function handleMixing() {
    const vocalArt = state.artifacts.converted_vocal || state.artifacts.vocals;
    if (!state.backendLive || !state.projectId || !vocalArt || !state.artifacts.instrumental) {
      toast('请先完成人声与伴奏准备');
      return;
    }
    stopPlayback();
    stopMixPreviewPlayback();
    const presetObj = state.mixPresets.find((p) => p.id === state.mix.preset);
    const presetName = presetObj ? presetObj.name : state.mix.preset;
    startBusy('mix', `人声优化混音与导出（${presetName} · ${state.mix.format.toUpperCase()}）`, '正在执行自动平衡、清晰度融合与伴奏退后处理...');
    try {
      const job = await apiFetch(`/api/v1/projects/${state.projectId}/mix`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildMixRequestPayload(vocalArt)),
      });
      const finished = await pollJob(job.id, `混音导出（${presetName} · ${state.mix.format.toUpperCase()}）`, 'mix');
      const mixId = finished.metrics?.mix_artifact_id;
      const items = (await apiFetch(`/api/v1/projects/${state.projectId}/artifacts`)).items || [];
      state.artifacts.mix = items.find((a) => a.id === mixId) || { id: mixId, kind: 'mix', filename: `mix.${state.mix.format}` };
      await fetchAndDecodeArtifact(state.artifacts.mix.id, 'mix');
      state.completedMax = 5;
      for (const k of ['source', 'vocals', 'inst', 'converted']) state.tracks[k] = { solo: false, mute: true };
      state.tracks.mix = { solo: false, mute: false };
      refreshProjectList();
      toast('最终优化混音成品已生成！');
    } catch (err) {
      toast(`混音导出失败：${err.message}`);
    } finally {
      endBusy();
      renderWorkbenchAll();
    }
  }

  function stopMixPreviewPlayback() {
    for (const n of mixPreviewNodes) {
      try { n.stop(); } catch {}
    }
    mixPreviewNodes = [];
    clearInterval(mixPreviewTimer);
    mixPreviewTimer = null;
    state.mixPreview.playing = false;
    state.mixPreview.progress = 0;
  }

  function syncMixPreviewPlayerUI() {
    const playBtn = document.getElementById('btnPlayMixPrev');
    if (playBtn) {
      playBtn.classList.toggle('playing', state.mixPreview.playing);
      playBtn.innerHTML = state.mixPreview.playing ? ICONS.pause : ICONS.play;
    }
    document.querySelectorAll('[data-mix-ab]').forEach((b) => b.classList.toggle('active', b.dataset.mixAb === state.mixPreview.ab));
    const bar = document.getElementById('mixPrevProgBar');
    if (bar) {
      bar.style.width = `${Math.round(state.mixPreview.progress * 100)}%`;
      bar.style.background = state.mixPreview.ab === 'optimized' ? 'var(--tungsten)' : 'var(--steel)';
    }
  }

  function toggleMixPreviewPlayback(resumeProgress = 0) {
    if (state.mixPreview.playing && resumeProgress === 0) {
      stopMixPreviewPlayback();
      paintMeters(0.04, 0.04);
      syncMixPreviewPlayerUI();
      return;
    }
    stopPlayback();
    stopSnippetPlayback();
    stopRefPlayback();
    for (const n of mixPreviewNodes) { try { n.stop(); } catch {} }
    mixPreviewNodes = [];
    clearInterval(mixPreviewTimer);

    const mode = state.mixPreview.ab;
    const optBuf = state.audioData.mix_preview.buffer;
    const rawVocBuf = state.audioData.converted.buffer || state.audioData.vocals.buffer;
    const rawInstBuf = state.audioData.inst.buffer;

    if (mode === 'optimized' && !optBuf) {
      toast('尚未生成混音试听片段');
      return;
    }
    if (mode === 'raw' && (!rawVocBuf || !rawInstBuf)) {
      toast('原始人声或伴奏缓冲尚未加载');
      return;
    }

    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    const outGain = audioCtx.createGain();
    outGain.gain.value = state.masterVolume;
    outGain.connect(analyser);
    analyser.connect(audioCtx.destination);

    const segStartSec = (state.mixPreview.segmentStartMs ?? state.mixPreview.startSec * 1000) / 1000;
    const totalDur = optBuf
      ? optBuf.duration
      : Math.max(0.5, ((state.mixPreview.segmentEndMs || (segStartSec + state.mixPreview.lengthSec) * 1000) - segStartSec * 1000) / 1000);
    const offsetWithin = Math.min(totalDur - 0.05, Math.max(0, resumeProgress * totalDur));
    const remainDur = Math.max(0.1, totalDur - offsetWithin);

    let primarySrc = null;
    if (mode === 'optimized') {
      const src = audioCtx.createBufferSource();
      src.buffer = optBuf;
      src.connect(outGain);
      src.start(0, offsetWithin, remainDur);
      mixPreviewNodes.push(src);
      primarySrc = src;
    } else {
      const sV = audioCtx.createBufferSource();
      sV.buffer = rawVocBuf;
      const gV = audioCtx.createGain();
      gV.gain.value = dbToLinear(state.mix.vocalDb);
      sV.connect(gV);
      gV.connect(outGain);
      sV.start(0, segStartSec + offsetWithin, remainDur);

      const sI = audioCtx.createBufferSource();
      sI.buffer = rawInstBuf;
      const gI = audioCtx.createGain();
      gI.gain.value = dbToLinear(state.mix.instDb);
      sI.connect(gI);
      gI.connect(outGain);
      sI.start(0, segStartSec + offsetWithin, remainDur);

      mixPreviewNodes.push(sV, sI);
      primarySrc = sV;
    }

    state.mixPreview.playing = true;
    state.mixPreview.progress = offsetWithin / totalDur;
    const t0 = audioCtx.currentTime - offsetWithin;
    syncMixPreviewPlayerUI();

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    primarySrc.onended = () => {
      if (mixPreviewNodes[0] === primarySrc && state.mixPreview.playing) {
        if (state.loopEnabled) {
          toggleMixPreviewPlayback(0.001);
          return;
        }
        stopMixPreviewPlayback();
        paintMeters(0.04, 0.04);
        syncMixPreviewPlayerUI();
      }
    };
    mixPreviewTimer = setInterval(() => {
      state.mixPreview.progress = Math.min(1, (audioCtx.currentTime - t0) / totalDur);
      syncMixPreviewPlayerUI();
      analyser.getByteFrequencyData(freqData);
      let s = 0;
      for (let i = 0; i < freqData.length; i++) s += freqData[i];
      const lv = Math.min(0.95, (s / (freqData.length * 255)) * 2.4 + 0.04);
      paintMeters(lv, lv * 0.96);
    }, 65);
  }

  // =========================================================================
  // Reference & Snippet Playback (Zero-Flicker In-Place Updates)
  // =========================================================================
  function stopRefPlayback() {
    if (refSourceNode) { try { refSourceNode.stop(); } catch {} refSourceNode = null; }
    state.seedvc.playingRef = false;
  }

  function toggleRefPlayback() {
    if (state.seedvc.playingRef) {
      stopRefPlayback();
      renderWorkbenchInspector();
      return;
    }
    const buf = state.audioData.reference.buffer;
    if (!buf) { toast('参考音频尚未加载'); return; }
    stopPlayback();
    stopSnippetPlayback();
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(audioCtx.destination);
    src.start(0);
    refSourceNode = src;
    state.seedvc.playingRef = true;
    src.onended = () => { if (refSourceNode === src) { state.seedvc.playingRef = false; refSourceNode = null; renderWorkbenchInspector(); } };
    renderWorkbenchInspector();
  }

  async function toggleRefRecording() {
    if (state.seedvc.recording) {
      clearInterval(recTimer);
      state.seedvc.recording = false;
      if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
      else renderWorkbenchInspector();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recChunks = [];
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) recChunks.push(e.data); };
      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        try {
          const blob = new Blob(recChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
          audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
          const decoded = await audioCtx.decodeAudioData(await blob.arrayBuffer());
          const wavFile = encodeAudioBufferToWavFile(decoded, `麦克风参考_${new Date().toTimeString().slice(0, 5).replace(':', '')}.wav`);
          await handleReferenceUpload(wavFile);
        } catch (err) { toast(`录音转 WAV 失败：${err.message}`); }
      };
      mediaRecorder.start();
      state.seedvc.recording = true;
      state.seedvc.recSec = 0;
      renderWorkbenchInspector();
      recTimer = setInterval(() => {
        state.seedvc.recSec += 0.2;
        const el = document.getElementById('refRecTimer');
        if (el) el.textContent = `${state.seedvc.recSec.toFixed(1)} 秒`;
        if (state.seedvc.recSec >= 15) toggleRefRecording();
      }, 200);
    } catch (err) { toast(`无法打开麦克风：${err.message}`); }
  }

  function stopSnippetPlayback() {
    if (snippetSourceNode) { try { snippetSourceNode.stop(); } catch {} snippetSourceNode = null; }
    clearInterval(snippetTimer);
    snippetTimer = null;
    state.snippet.playing = false;
    state.snippet.progress = 0;
  }

  function syncSnippetPlayerUI() {
    const playBtn = document.getElementById('btnPlaySnip');
    if (playBtn) {
      playBtn.classList.toggle('playing', state.snippet.playing);
      playBtn.innerHTML = state.snippet.playing ? ICONS.pause : ICONS.play;
    }
    document.querySelectorAll('[data-snip-ab]').forEach((b) => b.classList.toggle('active', b.dataset.snipAb === state.snippet.ab));
    const bar = document.getElementById('snipProgBar');
    if (bar) {
      bar.style.width = `${Math.round(state.snippet.progress * 100)}%`;
      bar.style.background = state.snippet.ab === 'converted' ? 'var(--tungsten)' : 'var(--steel)';
    }
  }

  function toggleSnippetPlayback(resumeProgress = 0) {
    if (state.snippet.playing && resumeProgress === 0) {
      stopSnippetPlayback();
      paintMeters(0.04, 0.04);
      syncSnippetPlayerUI();
      return;
    }
    stopPlayback();
    stopRefPlayback();
    if (snippetSourceNode) { try { snippetSourceNode.stop(); } catch {} snippetSourceNode = null; }
    clearInterval(snippetTimer);

    const mode = state.snippet.ab;
    const buf = mode === 'converted' ? state.audioData.preview.buffer : mode === 'original' ? state.audioData.vocals.buffer : state.audioData.source.buffer;
    if (!buf) {
      toast(mode === 'converted' ? '尚未生成试听片段' : mode === 'original' ? '人声干声尚未加载' : '原唱母带尚未加载');
      return;
    }
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    analyser.connect(audioCtx.destination);

    const segStartSec = (state.artifacts.preview?.segment_start_ms ?? state.snippet.startSec * 1000) / 1000;
    const totalDur = mode === 'converted' ? buf.duration : Math.min(state.snippet.lengthSec, Math.max(0.5, buf.duration - segStartSec));
    const offsetWithin = Math.min(totalDur - 0.05, Math.max(0, resumeProgress * totalDur));
    const startOffset = mode === 'converted' ? offsetWithin : segStartSec + offsetWithin;
    const remainDur = Math.max(0.1, totalDur - offsetWithin);

    src.start(0, startOffset, remainDur);
    snippetSourceNode = src;
    state.snippet.playing = true;
    state.snippet.progress = offsetWithin / totalDur;
    const t0 = audioCtx.currentTime - offsetWithin;
    syncSnippetPlayerUI();

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    src.onended = () => {
      if (snippetSourceNode === src && state.snippet.playing) {
        if (state.loopEnabled) {
          toggleSnippetPlayback(0.001);
          return;
        }
        stopSnippetPlayback();
        paintMeters(0.04, 0.04);
        syncSnippetPlayerUI();
      }
    };
    snippetTimer = setInterval(() => {
      state.snippet.progress = Math.min(1, (audioCtx.currentTime - t0) / totalDur);
      syncSnippetPlayerUI();
      analyser.getByteFrequencyData(freqData);
      let s = 0;
      for (let i = 0; i < freqData.length; i++) s += freqData[i];
      const lv = Math.min(0.95, (s / (freqData.length * 255)) * 2.4 + 0.04);
      paintMeters(lv, lv * 0.96);
    }, 65);
  }

  // =========================================================================
  // Live Seed-VC WebSocket Realtime Engine (/api/v1/realtime/seedvc)
  // =========================================================================
  function resampleLinear(input, srcRate, dstRate) {
    if (srcRate === dstRate) return new Float32Array(input);
    const outLen = Math.max(1, Math.round((input.length * dstRate) / srcRate));
    const out = new Float32Array(outLen);
    const ratio = (input.length - 1) / Math.max(1, outLen - 1);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = input[idx] || 0;
      const b = input[Math.min(input.length - 1, idx + 1)] || a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  function stopMicLevelProbe(quiet = true) {
    clearInterval(rtProbeTimer);
    rtProbeTimer = null;
    if (rtProbeStream) { rtProbeStream.getTracks().forEach((t) => t.stop()); rtProbeStream = null; }
    if (rtProbeCtx) { try { rtProbeCtx.close(); } catch {} rtProbeCtx = null; }
    if (state.realtime.probingMic) {
      state.realtime.probingMic = false;
      if (state.realtime.status !== 'running') {
        state.realtime.inputDb = -60;
        state.realtime.gateOpen = false;
      }
      const btn = document.getElementById('btnRtProbeMic');
      if (btn) {
        btn.classList.remove('active');
        btn.textContent = '检测电平';
      }
      updateRealtimeGateMeterDOM();
      if (!quiet) toast('已停止麦克风电平检测');
    }
  }

  async function startMicLevelProbe(autoSilent = false) {
    if (state.realtime.status === 'running' || state.realtime.status === 'connecting') return;
    stopMicLevelProbe(true);
    try {
      const audioConstraints = state.realtime.selectedDeviceId
        ? { deviceId: { exact: state.realtime.selectedDeviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        : { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      if (state.page !== 'realtime' || state.realtime.status !== 'idle') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      try { if (ctx.state === 'suspended') await ctx.resume(); } catch {}
      if (ctx.state === 'suspended' && autoSilent) {
        stream.getTracks().forEach((t) => t.stop());
        try { ctx.close(); } catch {}
        return;
      }
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);

      rtProbeStream = stream;
      rtProbeCtx = ctx;
      state.realtime.probingMic = true;

      const hadLabels = state.realtime.devices.some((d) => d.label);
      await refreshMicDevices();
      if (!hadLabels && state.page === 'realtime') renderStage();

      const btn = document.getElementById('btnRtProbeMic');
      if (btn) {
        btn.classList.add('active');
        btn.textContent = '停止检测';
      }

      const buf = new Float32Array(analyser.fftSize);
      rtProbeTimer = setInterval(() => {
        if (!rtProbeCtx || state.realtime.status !== 'idle') {
          stopMicLevelProbe(true);
          return;
        }
        if (rtProbeCtx.state === 'suspended') rtProbeCtx.resume().catch(() => {});
        analyser.getFloatTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
        const rms = Math.sqrt(sumSq / buf.length);
        const db = Math.max(-60, Math.min(0, 20 * Math.log10(Math.max(rms, 1e-6))));
        state.realtime.inputDb = db;
        state.realtime.gateOpen = !state.realtime.gateEnabled || db >= state.realtime.gateThresholdDb;
        updateRealtimeGateMeterDOM();
      }, 40);
    } catch (err) {
      if (!autoSilent) toast(`无法打开麦克风检测电平：${err.message}`);
    }
  }

  async function tryAutoProbeMicOnRealtimePage() {
    if (state.page !== 'realtime' || state.realtime.status !== 'idle' || state.realtime.probingMic) return;
    try {
      if (navigator.permissions?.query) {
        const perm = await navigator.permissions.query({ name: 'microphone' });
        if (perm.state === 'granted') await startMicLevelProbe(true);
      }
    } catch {}
  }

  function updateRealtimeGateMeterDOM() {
    const rt = state.realtime;
    const fill = document.getElementById('rtGateFill');
    const line = document.getElementById('rtGateLine');
    const dbEl = document.getElementById('rtInputDbVal');
    const stEl = document.getElementById('rtGateState');
    const thVal = document.getElementById('rtGateThVal');

    const metering = rt.status === 'running' || rt.probingMic;
    const thPct = Math.max(0, Math.min(100, ((rt.gateThresholdDb + 60) / 60) * 100));
    const lvPct = metering ? Math.max(0, Math.min(100, ((rt.inputDb + 60) / 60) * 100)) : 0;

    if (line) line.style.left = `${thPct.toFixed(1)}%`;
    if (thVal) thVal.textContent = `${rt.gateThresholdDb} dB`;
    if (fill) {
      fill.style.width = `${lvPct.toFixed(1)}%`;
      fill.classList.toggle('open', Boolean(metering && (!rt.gateEnabled || rt.gateOpen)));
    }
    if (dbEl) dbEl.textContent = metering ? `${rt.inputDb.toFixed(1)} dB` : '-- dB';
    if (stEl) {
      if (!rt.gateEnabled) {
        stEl.textContent = metering ? '直通检测中（未过滤）' : '门限已关闭（直通）';
        stEl.style.color = 'var(--text-3)';
      } else if (!metering) {
        stEl.textContent = '点右侧「检测电平」可先校准门限';
        stEl.style.color = 'var(--text-3)';
      } else if (rt.status === 'running') {
        if (rt.gateOpen) {
          stEl.textContent = '● 语音通过 · 变声中';
          stEl.style.color = 'var(--green)';
        } else {
          stEl.textContent = `○ 低于门限 · 已过滤 (${rt.gatedFrames})`;
          stEl.style.color = 'var(--text-3)';
        }
      } else {
        if (rt.gateOpen) {
          stEl.textContent = '● 试麦通过（会触发变声）';
          stEl.style.color = 'var(--green)';
        } else {
          stEl.textContent = '○ 试麦低于门限（将被过滤）';
          stEl.style.color = 'var(--text-3)';
        }
      }
    }
  }

  function updateRealtimeTelemetryDOM() {
    const rt = state.realtime;
    const stEl = document.getElementById('rtStatusBadge');
    const infEl = document.getElementById('rtInferVal');
    const totEl = document.getElementById('rtTotalVal');
    const frmEl = document.getElementById('rtFrameVal');
    const warnEl = document.getElementById('rtOverloadWarn');
    const over = rt.status === 'running' && rt.inferenceMs > rt.blockTargetMs;

    if (stEl) stEl.textContent = rt.statusText;
    if (infEl) {
      infEl.textContent = rt.status === 'running' ? `${rt.inferenceMs.toFixed(1)} ms` : '--';
      infEl.style.color = over ? 'var(--red)' : 'var(--green)';
    }
    if (totEl) totEl.textContent = rt.status === 'running' ? `${Math.round(rt.blockMs + rt.crossfadeMs + rt.inferenceMs)} ms` : '--';
    if (frmEl) frmEl.textContent = rt.status === 'running' ? `#${rt.frameIndex}` : '--';
    if (warnEl) {
      warnEl.style.display = over ? 'block' : 'none';
      warnEl.textContent = `单块推理耗时（${rt.inferenceMs.toFixed(1)} ms）超出分块时长（${rt.blockTargetMs} ms），建议调低扩散步数或增大分块时长以防卡顿。`;
    }
    drawRealtimeSparkline();
  }

  function drawRealtimeSparkline() {
    const cv = document.getElementById('rtSparkline');
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 520;
    const h = cv.clientHeight || 86;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const hist = state.realtime.historyMs;
    const limit = state.realtime.blockTargetMs || 180;
    const maxY = Math.max(limit * 1.4, ...hist, 120);

    // Subtle horizontal gridlines
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 1;
    for (let g = 1; g <= 3; g++) {
      const gy = Math.round((h / 4) * g) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
    }

    // Threshold ceiling line (block_ms)
    const ty = h - (limit / maxY) * (h - 10) - 5;
    ctx.strokeStyle = 'rgba(224,108,117,0.48)';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(0, ty);
    ctx.lineTo(w, ty);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(224,108,117,0.72)';
    ctx.font = '10px monospace';
    ctx.fillText(`上限 ${limit} ms`, 6, Math.max(11, ty - 4));

    if (!hist.length) {
      ctx.fillStyle = 'rgba(146,146,158,0.45)';
      ctx.font = '11.5px sans-serif';
      ctx.fillText('启动实时变声后，将在此实时绘制每帧推理耗时曲线', 10, h / 2 + 4);
      return;
    }

    const step = w / Math.max(32, hist.length - 1);
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(97,174,214,0.22)');
    grad.addColorStop(1, 'rgba(97,174,214,0.0)');

    ctx.beginPath();
    hist.forEach((v, idx) => {
      const x = idx * step;
      const y = h - (v / maxY) * (h - 10) - 5;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    const lastX = (hist.length - 1) * step;
    ctx.lineTo(lastX, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.strokeStyle = '#61aed6';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    hist.forEach((v, idx) => {
      const x = idx * step;
      const y = h - (v / maxY) * (h - 10) - 5;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  function stopRealtimeSession(silent = false) {
    if (rtWs) {
      try {
        if (rtWs.readyState === WebSocket.OPEN) rtWs.send(JSON.stringify({ type: 'stop' }));
        rtWs.close();
      } catch {}
      rtWs = null;
    }
    if (rtProcessor) { try { rtProcessor.disconnect(); } catch {} rtProcessor = null; }
    if (rtStream) { rtStream.getTracks().forEach((t) => t.stop()); rtStream = null; }
    if (rtCtx) { try { rtCtx.close(); } catch {} rtCtx = null; }
    rtInFlight = false;
    rtGateHoldBlocks = 0;
    rtSampleBuffer = [];
    state.realtime.status = 'idle';
    state.realtime.statusText = '已停止';
    state.realtime.inputDb = -60;
    state.realtime.gateOpen = false;
    paintMeters(0.04, 0.04);
    if (!silent) toast('实时变声会话已停止');
    if (state.page === 'realtime') renderStage();
    scheduleTelemetryPoll();
  }

  async function startRealtimeSession() {
    if (state.realtime.status === 'running' || state.realtime.status === 'connecting') {
      stopRealtimeSession();
      return;
    }
    if (!state.backendLive) {
      toast('请先确保本地后端已连接');
      return;
    }
    const refId = state.realtime.referenceArtifactId || state.artifacts.reference?.id;
    if (!refId) {
      toast('请先选择或上传一段目标参考音频');
      return;
    }

    stopPlayback();
    stopSnippetPlayback();
    stopMicLevelProbe(true);
    state.realtime.status = 'connecting';
    const selModelId = state.realtime.voiceModelId || state.realtime.caps?.model_id || 'seedvc-realtime';
    state.realtime.statusText = `正在加载并预热 ${selModelId}（约 8 秒，预热后首帧低延迟）...`;
    state.realtime.errorMsg = '';
    state.realtime.historyMs = [];
    state.realtime.frameIndex = 0;
    state.realtime.gatedFrames = 0;
    state.realtime.inputDb = -60;
    state.realtime.gateOpen = false;
    rtGateHoldBlocks = 0;
    renderStage();
    scheduleTelemetryPoll();

    try {
      const audioConstraints = state.realtime.selectedDeviceId
        ? { deviceId: { exact: state.realtime.selectedDeviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        : { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      rtStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      rtCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (rtCtx.state === 'suspended') await rtCtx.resume();
      rtNextPlayTime = rtCtx.currentTime;

      const ws = new WebSocket(`${wsBase()}/api/v1/realtime/seedvc`);
      ws.binaryType = 'arraybuffer';
      rtWs = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({
          type: 'start',
          reference_artifact_id: refId,
          voice_model_id: selModelId,
          sample_rate: state.realtime.sampleRate,
          channels: 1,
          block_ms: state.realtime.blockMs,
          crossfade_ms: state.realtime.crossfadeMs,
          diffusion_steps: state.realtime.diffusionSteps,
          inference_cfg_rate: state.realtime.cfgRate,
          max_prompt_length: state.realtime.maxPromptSec,
          extra_context_ms: 2500,
          extra_model_context_ms: 500,
          extra_right_ms: 20,
          fp16: true,
        }));
      };

      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'ready') {
            rtBlockFrames = msg.block_frames || Math.round((msg.sample_rate * state.realtime.blockMs) / 1000);
            rtTargetSr = msg.sample_rate || state.realtime.sampleRate;
            state.realtime.status = 'running';
            state.realtime.statusText = `运行中 · ${msg.model_id || msg.model} (${msg.device || 'cuda'})`;
            state.realtime.modelLabel = msg.model_id || msg.model || '';
            state.realtime.deviceLabel = msg.device || '';
            state.realtime.blockTargetMs = state.realtime.blockMs;
            toast('Seed-VC 实时变声已启动，开始说话即可监听！');

            // Start capturing mic audio into exact Float32 block_frames packets
            const src = rtCtx.createMediaStreamSource(rtStream);
            const proc = rtCtx.createScriptProcessor(2048, 1, 1);
            rtProcessor = proc;
            rtSampleBuffer = [];
            rtInFlight = false;

            proc.onaudioprocess = (e) => {
              if (!rtWs || rtWs.readyState !== WebSocket.OPEN) return;
              const raw = e.inputBuffer.getChannelData(0);

              // Live input RMS dBFS meter update
              let sumSqRaw = 0;
              for (let i = 0; i < raw.length; i++) sumSqRaw += raw[i] * raw[i];
              const rmsRaw = Math.sqrt(sumSqRaw / Math.max(1, raw.length));
              state.realtime.inputDb = Math.max(-60, Math.min(0, 20 * Math.log10(Math.max(rmsRaw, 1e-6))));
              updateRealtimeGateMeterDOM();

              const resampled = resampleLinear(raw, rtCtx.sampleRate, rtTargetSr);
              for (let i = 0; i < resampled.length; i++) rtSampleBuffer.push(resampled[i]);

              if (rtSampleBuffer.length >= rtBlockFrames && !rtInFlight) {
                const frame = new Float32Array(rtSampleBuffer.splice(0, rtBlockFrames));
                // Keep buffer bounded to 2 blocks max to prevent runaway latency
                if (rtSampleBuffer.length > rtBlockFrames * 2) {
                  rtSampleBuffer = rtSampleBuffer.slice(-rtBlockFrames);
                }

                // Compute block RMS in dBFS for input noise gate
                let bSumSq = 0;
                for (let i = 0; i < frame.length; i++) bSumSq += frame[i] * frame[i];
                const bRms = Math.sqrt(bSumSq / Math.max(1, frame.length));
                const blockDb = Math.max(-60, Math.min(0, 20 * Math.log10(Math.max(bRms, 1e-6))));

                const rt = state.realtime;
                if (!rt.gateEnabled || blockDb >= rt.gateThresholdDb) {
                  rtGateHoldBlocks = Math.max(1, Math.round((rt.gateHoldMs || 260) / rt.blockMs));
                  rt.gateOpen = true;
                  rtInFlight = true;
                  rtWs.send(frame.buffer);
                } else if (rtGateHoldBlocks > 0) {
                  rtGateHoldBlocks--;
                  rt.gateOpen = true;
                  // Smooth 40ms fade-out on the final hold block so SOLA decays cleanly to silence
                  if (rtGateHoldBlocks === 0) {
                    const fadeN = Math.min(frame.length, Math.round(rtTargetSr * 0.04));
                    for (let i = 0; i < fadeN; i++) {
                      frame[frame.length - fadeN + i] *= 1 - i / fadeN;
                    }
                  }
                  rtInFlight = true;
                  rtWs.send(frame.buffer);
                } else {
                  // Below threshold & hold expired: drop noisy silence frame cleanly
                  rt.gateOpen = false;
                  rt.gatedFrames++;
                  rtNextPlayTime = 0;
                  paintMeters(0.03, 0.03);
                  updateRealtimeGateMeterDOM();
                }
              }
            };
            const silentSink = rtCtx.createGain();
            silentSink.gain.value = 0;
            src.connect(proc);
            proc.connect(silentSink);
            silentSink.connect(rtCtx.destination);
            renderStage();
          } else if (msg.type === 'metrics') {
            rtInFlight = false;
            state.realtime.frameIndex = msg.frame_index ?? state.realtime.frameIndex + 1;
            state.realtime.inferenceMs = Number(msg.inference_ms || 0);
            state.realtime.blockTargetMs = Number(msg.block_ms || state.realtime.blockMs);
            state.realtime.historyMs.push(state.realtime.inferenceMs);
            if (state.realtime.historyMs.length > 48) state.realtime.historyMs.shift();
            updateRealtimeTelemetryDOM();
          } else if (msg.type === 'error') {
            state.realtime.errorMsg = msg.message || '实时推理错误';
            toast(`实时变声错误：${state.realtime.errorMsg}`);
            stopRealtimeSession(true);
          }
        } else if (ev.data instanceof ArrayBuffer) {
          // Converted Float32 mono audio block from Seed-VC
          const floats = new Float32Array(ev.data);
          let peak = 0;
          for (let i = 0; i < floats.length; i++) {
            const a = Math.abs(floats[i]);
            if (a > peak) peak = a;
          }
          paintMeters(Math.min(0.96, peak * 1.4), Math.min(0.96, peak * 1.35));
          if (state.realtime.monitorOutput && rtCtx && floats.length > 0) {
            const abuf = rtCtx.createBuffer(1, floats.length, rtTargetSr);
            abuf.copyToChannel(floats, 0);
            const node = rtCtx.createBufferSource();
            node.buffer = abuf;
            const g = rtCtx.createGain();
            g.gain.value = state.masterVolume;
            node.connect(g);
            g.connect(rtCtx.destination);
            const now = rtCtx.currentTime;
            if (rtNextPlayTime < now || rtNextPlayTime > now + 0.6) rtNextPlayTime = now + 0.02;
            node.start(rtNextPlayTime);
            rtNextPlayTime += abuf.duration;
          }
        }
      };

      ws.onerror = () => {
        state.realtime.errorMsg = 'WebSocket 连接中断或失败';
        stopRealtimeSession(true);
      };
      ws.onclose = () => {
        if (state.realtime.status !== 'idle') stopRealtimeSession(true);
      };
    } catch (err) {
      state.realtime.errorMsg = err.message;
      toast(`启动实时变声失败：${err.message}`);
      stopRealtimeSession(true);
    }
  }

  // =========================================================================
  // UI Rendering: Chrome, Knobs, Decoupled Workbench, Realtime, Vault, Models, History, Settings
  // =========================================================================
  function getActiveLanes() {
    const lanes = [];
    if (state.artifacts.source) lanes.push({ key: 'source', title: '原唱母带', meta: state.sourceMeta.name, color: '#d4d4dc' });
    if (state.artifacts.vocals) lanes.push({ key: 'vocals', title: '人声干声', meta: `${state.sep.model} · 44.1 kHz`, color: '#61aed6' });
    if (state.artifacts.instrumental) lanes.push({ key: 'inst', title: '纯净伴奏', meta: `${state.sep.model} · 44.1 kHz`, color: '#9589c4' });
    if (state.artifacts.converted_vocal) lanes.push({ key: 'converted', title: '变声人声', meta: `Seed-VC · ${state.seedvc.voiceModelId}`, color: '#d99b43' });
    if (state.artifacts.mix) lanes.push({ key: 'mix', title: '混音成品', meta: `${state.mix.format.toUpperCase()} · ${state.mix.sr / 1000} kHz`, color: '#72b8a8' });
    return lanes;
  }

  function getPendingLanes() {
    const pending = [];
    if (state.busyAction === 'separation') {
      if (!state.artifacts.vocals) pending.push({ key: 'p_voc', title: '人声干声', meta: 'BS-RoFormer 分离中', color: '#61aed6', scan: 'rgba(97,174,214,0.22)' });
      if (!state.artifacts.instrumental) pending.push({ key: 'p_inst', title: '纯净伴奏', meta: 'BS-RoFormer 分离中', color: '#9589c4', scan: 'rgba(149,137,196,0.22)' });
    } else if (state.busyAction === 'conversion' && !state.artifacts.converted_vocal) {
      pending.push({ key: 'p_conv', title: '变声人声', meta: 'Seed-VC 推理中', color: '#d99b43', scan: 'rgba(217,155,67,0.24)' });
    } else if (state.busyAction === 'mix' && !state.artifacts.mix) {
      pending.push({ key: 'p_mix', title: '混音成品', meta: '母带对齐混音中', color: '#72b8a8', scan: 'rgba(114,184,168,0.22)' });
    }
    return pending;
  }

  function renderChrome() {
    const shell = document.getElementById('studioShell');
    const btnD = document.getElementById('btnModeDesktop');
    const btnC = document.getElementById('btnModeCloud');
    const led = document.getElementById('nodeLed');
    const txt = document.getElementById('nodeStatusText');
    const dock = document.getElementById('hwDock');

    shell.classList.toggle('mode-cloud', state.mode === 'cloud');
    btnD.classList.toggle('active', state.mode === 'desktop');
    btnC.classList.toggle('active', state.mode === 'cloud');

    const vramUsedG = (state.system.vramUsedMb / 1024).toFixed(1);
    const vramTotalG = (state.system.vramTotalMb / 1024).toFixed(1);
    const vramPct = state.system.vramTotalMb ? Math.min(100, Math.round((state.system.vramUsedMb / state.system.vramTotalMb) * 100)) : 0;
    const utilPct = state.system.utilizationPct;
    const tempStr = state.system.temperatureC !== null && state.system.temperatureC !== undefined ? `${state.system.temperatureC}°C` : '';
    const utilRow =
      utilPct !== null && utilPct !== undefined
        ? `<div>
             <div class="mono" style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--text-2);margin-bottom:4px">
               <span>GPU 核心</span><span style="color:${utilPct >= 80 ? 'var(--tungsten)' : 'var(--text-1)'}">${utilPct}%</span>
             </div>
             <div class="hair-bar"><div class="hair-bar-fill" style="width:${Math.min(100, utilPct)}%;background:${utilPct >= 80 ? 'var(--tungsten)' : 'var(--steel)'}"></div></div>
           </div>`
        : '';

    if (state.mode === 'desktop') {
      led.className = `status-dot ${state.backendLive ? 'green' : 'red'}`;
      txt.textContent = state.backendLive ? '本地服务已连接' : '未连接后端';
      dock.innerHTML = `
        <div class="hw-head"><span>本地显卡</span><span class="mono" style="color:${state.backendLive ? 'var(--green)' : 'var(--red)'}">${state.backendLive ? (tempStr || '在线') : '离线'}</span></div>
        <div class="hw-name">${state.system.gpuName.replace('NVIDIA GeForce ', '')}</div>
        <div>
          <div class="mono" style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--text-2);margin-bottom:4px">
            <span>显存占用</span><span style="color:var(--text-1)">${vramUsedG} / ${vramTotalG} GB</span>
          </div>
          <div class="hair-bar"><div class="hair-bar-fill" style="width:${vramPct}%"></div></div>
        </div>
        ${utilRow}
        <div class="hw-foot mono"><span>${state.system.diskFreeGb || '--'} GB 可用</span><span>${state.models.length} 模型</span></div>
      `;
    } else {
      led.className = `status-dot ${state.backendLive ? 'blue' : 'red'}`;
      txt.textContent = state.backendLive ? '云端节点已连接' : '未连接云端节点';
      dock.innerHTML = `
        <div class="hw-head"><span>个人云端节点</span><span class="mono" style="color:${state.backendLive ? 'var(--steel)' : 'var(--red)'}">${state.backendLive ? (tempStr || '在线') : '未连接'}</span></div>
        <div class="hw-name">${state.backendLive ? state.system.gpuName : state.apiUrlCloud}</div>
        <div>
          <div class="mono" style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--text-2);margin-bottom:4px">
            <span>远程显存</span><span style="color:var(--text-1)">${vramUsedG} / ${vramTotalG} GB</span>
          </div>
          <div class="hair-bar"><div class="hair-bar-fill" style="width:${vramPct}%;background:var(--steel)"></div></div>
        </div>
        ${utilRow}
        <div class="hw-foot mono"><span>${state.models.length} 模型</span><span>免账号模式</span></div>
      `;
    }
  }

  function knobHtml({ id, label, value, min, max, step, defVal, color, format }) {
    const ratio = (value - min) / (max - min || 1);
    const angle = -135 + ratio * 270;
    const r = 24;
    const circ = 2 * Math.PI * r;
    const arc = circ * 0.75;
    return `
      <div class="knob-item">
        <div class="knob-ring" data-knob-id="${id}" data-min="${min}" data-max="${max}" data-step="${step}" data-def="${defVal}" title="上下拖拽微调 · 滚轮调节 · 双击复位">
          <svg width="62" height="62" viewBox="0 0 62 62">
            <circle cx="31" cy="31" r="${r}" fill="none" stroke="#23232b" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="${arc} ${circ}" transform="rotate(135 31 31)"/>
            <circle class="k-arc" cx="31" cy="31" r="${r}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="${arc * ratio} ${circ}" transform="rotate(135 31 31)"/>
          </svg>
          <div class="knob-body" style="transform:rotate(${angle}deg)">
            <span class="knob-needle" style="background:${color}"></span>
          </div>
        </div>
        <span class="knob-readout mono" data-knob-val="${id}">${format(value)}</span>
        <span class="knob-caption">${label}</span>
      </div>
    `;
  }

  function updateKnobVisual(id, clamped, min, max, format) {
    const el = document.querySelector(`.knob-ring[data-knob-id="${id}"]`);
    if (!el) return;
    const ratio = (clamped - min) / (max - min || 1);
    const r = 24;
    const circ = 2 * Math.PI * r;
    const arc = circ * 0.75;
    el.querySelector('.knob-body').style.transform = `rotate(${-135 + ratio * 270}deg)`;
    el.querySelector('.k-arc').setAttribute('stroke-dasharray', `${arc * ratio} ${circ}`);
    const out = document.querySelector(`[data-knob-val="${id}"]`);
    if (out) out.textContent = format(clamped);
  }

  function bindKnobs(map) {
    document.querySelectorAll('.knob-ring').forEach((el) => {
      const id = el.dataset.knobId;
      const cfg = map[id];
      if (!cfg) return;
      const min = Number(el.dataset.min);
      const max = Number(el.dataset.max);
      const step = Number(el.dataset.step);
      const defVal = Number(el.dataset.def);

      const apply = (raw) => {
        const snapped = Math.round((raw - min) / step) * step + min;
        const clamped = Math.min(max, Math.max(min, Number(snapped.toFixed(4))));
        cfg.set(clamped);
        updateKnobVisual(id, clamped, min, max, cfg.format);
      };

      let sy = null;
      let sv = 0;
      el.onpointerdown = (e) => { el.setPointerCapture(e.pointerId); sy = e.clientY; sv = cfg.get(); };
      el.onpointermove = (e) => { if (sy !== null) apply(sv + ((sy - e.clientY) / 130) * (max - min)); };
      el.onpointerup = (e) => { if (sy !== null) { el.releasePointerCapture(e.pointerId); sy = null; } };
      el.onwheel = (e) => { e.preventDefault(); apply(cfg.get() + (e.deltaY < 0 ? step : -step)); };
      el.ondblclick = () => apply(defVal);
    });
  }

  function drawTimelineCanvases() {
    document.querySelectorAll('canvas.track-wave-canvas').forEach((cv) => {
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth || 680;
      const h = cv.clientHeight || 52;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      const ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const key = cv.dataset.key;
      const color = cv.dataset.color || '#d4d4dc';
      const peaks = state.audioData[key]?.peaks;
      const count = peaks ? peaks.length : 280;

      ctx.strokeStyle = 'rgba(255,255,255,0.032)';
      ctx.lineWidth = 1;
      const gridDivs = 16 * state.timelineZoom;
      for (let g = 1; g < gridDivs; g++) {
        const gx = Math.round((w / gridDivs) * g) + 0.5;
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }

      const mid = h / 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.045)';
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(w, mid);
      ctx.stroke();

      if (peaks) {
        const step = w / count;
        const barW = Math.max(1, step * 0.56);
        for (let i = 0; i < count; i++) {
          const played = i / count <= state.playProgress;
          const bh = Math.max(2, peaks[i] * (h - 10));
          ctx.fillStyle = played ? color : `${color}45`;
          ctx.fillRect(i * step, mid - bh / 2, barW, bh);
        }
      } else {
        ctx.fillStyle = 'rgba(146,146,158,0.45)';
        ctx.font = '11px sans-serif';
        ctx.fillText('正在解码音频波形...', 12, mid + 4);
      }

      // Highlight snippet preview band on Step 03
      if (state.step === 3 && state.sourceMeta.durationSec > 0) {
        const dur = state.sourceMeta.durationSec;
        const seg = state.snippet;
        const x1 = Math.max(0, Math.min(w, (seg.startSec / dur) * w));
        const x2 = Math.max(x1 + 8, Math.min(w, ((seg.startSec + seg.lengthSec) / dur) * w));
        const isReadyClean = seg.ready && !seg.dirty;
        const activeCol = isReadyClean ? '#d99b43' : '#61aed6';
        ctx.fillStyle = isReadyClean ? 'rgba(217,155,67,0.15)' : 'rgba(97,174,214,0.13)';
        ctx.fillRect(x1, 0, x2 - x1, h);
        ctx.fillStyle = activeCol;
        ctx.fillRect(x1, 0, 2.5, h);
        ctx.fillRect(x2 - 2.5, 0, 2.5, h);
      }

      const px = Math.round(state.playProgress * w) + 0.5;
      ctx.strokeStyle = '#ededf0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
    });
  }

  function drawRefMiniWave() {
    const cv = document.getElementById('refMiniWave');
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 300;
    const h = cv.clientHeight || 28;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const peaks = state.audioData.reference.peaks;
    const count = peaks ? peaks.length : 84;
    const step = w / count;
    const mid = h / 2;
    for (let i = 0; i < count; i++) {
      const amp = peaks ? peaks[i] : 0.15;
      const bh = Math.max(2, amp * (h - 6));
      ctx.fillStyle = state.seedvc.playingRef ? '#d99b43' : '#61aed6';
      ctx.fillRect(i * step, mid - bh / 2, Math.max(1.2, step * 0.56), bh);
    }
  }

  function renderEngineBox() {
    const box = document.getElementById('engineDockBox');
    if (!box) return;
    const j = state.job;
    const dotClass = j.status === 'running' || j.status === 'queued' ? '' : j.status === 'completed' ? 'green' : j.status === 'failed' ? 'red' : 'blue';
    box.innerHTML = `
      <div class="strip-label">
        <span>推理引擎状态</span>
        <span style="display:inline-flex;align-items:center;gap:5px;color:var(--text-1)">
          <span class="status-dot ${dotClass}"></span>${STATUS_CN[j.status] || '空闲'}
        </span>
      </div>
      <div style="font-size:12px;color:var(--text-2)">${j.message}</div>
      ${j.errorMessage ? `<div style="font-size:11px;color:var(--red);word-break:break-word">${j.errorCode ? `[${j.errorCode}] ` : ''}${j.errorMessage}</div>` : ''}
      <div class="hair-bar"><div class="hair-bar-fill" style="width:${j.progress}%;background:${j.status === 'running' ? 'var(--tungsten)' : j.status === 'failed' ? 'var(--red)' : 'var(--text-1)'}"></div></div>
      <div class="mono" style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--text-3)">
        <span>进度 ${j.progress}%</span>
        <span id="dockElapsed">${j.elapsed ? `已耗时 ${j.elapsed} 秒` : (state.projectId ? `项目 ${state.projectId.slice(0, 8)}` : '未创建项目')}</span>
      </div>
      ${state.showLogs ? `<div class="surface-well mono" style="padding:8px;max-height:110px;overflow-y:auto;font-size:10.5px;line-height:1.5;color:var(--text-2)">${state.logs.slice(-12).map((l) => `<div>${l}</div>`).join('') || '暂无日志'}</div>` : ''}
    `;
  }

  // =========================================================================
  // Decoupled Zero-Flicker Workbench Mounting & Partial Updaters
  // =========================================================================
  function mountWorkbenchShell(root) {
    const dbSegs = Array.from({ length: 20 }).map(() => '<span class="db-seg"></span>').join('');
    root.innerHTML = `
      <div id="wbProjBar" class="wb-project-bar"></div>
      <div id="wbStepBar" class="step-toolbar"></div>
      <div id="wbBannerSlot"></div>
      <section id="dawTimeline" class="daw-timeline"></section>
      <section class="console-lower">
        <div id="wbInspector" class="inspector-pane"></div>
        <aside class="master-strip">
          <div class="strip-label">
            <span>主输出电平</span>
            <span class="mono" style="color:var(--text-3)">实时监听</span>
          </div>
          <div class="db-meter-panel">
            <div class="db-scale mono"><span>0</span><span>-6</span><span>-12</span><span>-24</span><span>-48</span></div>
            <div class="db-col"><div class="db-track" data-db-col="L">${dbSegs}</div><span class="db-ch-lbl">左</span></div>
            <div class="db-col"><div class="db-track" data-db-col="R">${dbSegs}</div><span class="db-ch-lbl">右</span></div>
          </div>
          <div class="surface" style="padding:12px;display:flex;flex-direction:column;gap:11px">
            <div class="fader-row">
              <div class="strip-label"><span>人声平衡</span><span id="lblVocDb" class="mono">${state.mix.vocalDb > 0 ? '+' : ''}${state.mix.vocalDb.toFixed(1)} dB</span></div>
              <input id="rngVocDb" type="range" min="-24" max="24" step="0.5" value="${state.mix.vocalDb}" />
            </div>
            <div class="fader-row">
              <div class="strip-label"><span>伴奏平衡</span><span id="lblInstDb" class="mono">${state.mix.instDb > 0 ? '+' : ''}${state.mix.instDb.toFixed(1)} dB</span></div>
              <input id="rngInstDb" type="range" min="-24" max="24" step="0.5" value="${state.mix.instDb}" />
            </div>
          </div>
          <div id="engineDockBox" class="surface" style="padding:12px;display:flex;flex-direction:column;gap:9px;margin-top:auto"></div>
        </aside>
      </section>
    `;
    document.getElementById('rngVocDb').oninput = (e) => syncGainControls('vocal', Number(e.target.value));
    document.getElementById('rngInstDb').oninput = (e) => syncGainControls('inst', Number(e.target.value));
    wbMounted = true;
    lastTimelineSignature = '';
  }

  function renderWorkbenchProjectBar() {
    const bar = document.getElementById('wbProjBar');
    if (!bar) return;
    const songProjects = state.history.filter((p) => p.mode === 'song_conversion' && !p.name.startsWith('音色库 · '));
    const optionsHtml = [
      ...(state.projectId ? [] : [`<option value="__draft__" selected>未保存空白项目</option>`]),
      ...songProjects.map((p) => `<option value="${p.id}" ${p.id === state.projectId ? 'selected' : ''}>${p.name}（${STATUS_CN[p.status] || p.status}）</option>`),
    ].join('');

    bar.innerHTML = `
      <div class="wb-proj-left">
        <span style="font-size:11px;color:var(--text-3);white-space:nowrap">歌曲项目</span>
        ${
          state.projectId
            ? `<select id="wbProjSel" class="field-select" style="width:min(340px,46vw);height:26px;font-size:12px" title="点击切换已保存的歌曲项目">${optionsHtml}</select>`
            : `<input id="topProjInput" class="inline-proj-input" style="max-width:260px" value="${(state.projectName || '未命名歌曲项目').replace(/"/g, '&quot;')}" aria-label="新建歌曲项目名称" />
               ${songProjects.length ? `<select id="wbProjSel" class="field-select" style="width:170px;height:26px;font-size:11.5px;color:var(--text-2)" title="打开已有歌曲项目"><option value="__draft__" selected>打开已有项目...</option>${songProjects.map((p) => `<option value="${p.id}">${p.name}</option>`).join('')}</select>` : ''}`
        }
        <span id="topFormatTag" class="mono" style="font-size:10.5px;color:var(--text-3);white-space:nowrap;flex-shrink:0">
          ${state.artifacts.source ? `${state.sourceMeta.sampleRate} · ${state.sourceMeta.channels}` : '等待导入原唱'}
        </span>
      </div>
      <div class="wb-proj-right">
        <button id="btnNewProject" class="btn" type="button" style="height:24px;padding:0 9px;font-size:11.5px" title="新建空白歌曲项目">+ 新建项目</button>
        <button id="btnAllProjects" class="btn btn-ghost" type="button" style="height:24px;padding:0 8px;font-size:11.5px">全部历史</button>
      </div>
    `;

    const sel = document.getElementById('wbProjSel');
    if (sel) {
      sel.onchange = (e) => {
        const val = e.target.value;
        if (val === '__draft__') return;
        const found = state.history.find((p) => p.id === val);
        if (found) openProjectFromBackend(found);
      };
    }
    const inp = document.getElementById('topProjInput');
    if (inp) {
      inp.oninput = (e) => {
        state.projectName = e.target.value;
        updateTransportUI();
      };
    }
    document.getElementById('btnNewProject').onclick = () => {
      resetProject();
      toast('已新建空白歌曲项目');
    };
    document.getElementById('btnAllProjects').onclick = () => {
      state.page = 'history';
      syncRail();
      renderStage();
    };
  }

  function renderWorkbenchStepBar() {
    const bar = document.getElementById('wbStepBar');
    if (!bar) return;
    const steps = [[1, '导入原唱'], [2, '分离人声'], [3, '选择音色'], [4, '对比试听'], [5, '混音导出']];
    bar.innerHTML = `
      <div class="step-tabs">
        ${steps
          .map(([id, label]) => {
            const active = id === state.step;
            const done = id <= state.completedMax;
            const stepRunning =
              (id === 2 && state.busyAction === 'separation') ||
              (id === 3 && (state.busyAction === 'preview' || state.busyAction === 'conversion')) ||
              (id === 5 && (state.busyAction === 'mix' || state.busyAction === 'mix_preview'));
            return `
              <button type="button" class="step-tab ${active ? 'active' : done ? 'done' : ''}" data-step="${id}">
                ${stepRunning ? '<span class="spin-ring" style="width:11px;height:11px;color:var(--tungsten)"></span>' : `<span class="step-idx mono">${done && !active ? '✓' : '0' + id}</span>`}
                <span>${label}</span>
              </button>`;
          })
          .join('')}
      </div>
      <div style="display:flex;align-items:center;gap:8px">
        <span class="mono" style="font-size:10.5px;color:var(--text-3)">空格 播放 · ←/→ 5秒 · L 循环</span>
        <button id="btnLogToggle" class="btn btn-ghost" type="button">${ICONS.terminal} 日志</button>
      </div>
    `;
    bar.querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => {
      state.step = Number(b.dataset.step);
      renderWorkbenchStepBar();
      renderWorkbenchInspector();
      applyLiveMixDSP();
      drawTimelineCanvases(); // Zero DOM rebuild on timeline!
    }));
    document.getElementById('btnLogToggle').onclick = () => { state.showLogs = !state.showLogs; renderEngineBox(); };
  }

  function renderWorkbenchBanner() {
    const slot = document.getElementById('wbBannerSlot');
    if (!slot) return;
    if (!state.busyAction) {
      slot.innerHTML = '';
      return;
    }
    slot.innerHTML = `
      <div class="active-job-banner">
        <div class="active-job-top">
          <div style="display:flex;align-items:center;gap:9px;min-width:0">
            <span class="spin-ring" style="color:var(--tungsten)"></span>
            <span style="font-size:12.5px;font-weight:600;color:var(--text-1)">${state.busyTitle}</span>
            <span id="liveJobMessage" style="font-size:12px;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${state.job.message}</span>
          </div>
          <div class="mono" style="display:flex;align-items:center;gap:12px;font-size:11.5px;flex-shrink:0">
            <span id="liveJobElapsed" style="color:var(--tungsten)">已耗时 ${fmtTime(state.job.elapsed, true)}</span>
            <span id="liveJobPct" style="color:var(--text-1)">${state.job.progress}%</span>
          </div>
        </div>
        <div class="active-job-progress">
          <div id="liveJobFill" class="active-job-progress-fill" style="width:${Math.max(8, state.job.progress)}%"></div>
        </div>
      </div>
    `;
  }

  function renderWorkbenchTimeline(force = false) {
    const tl = document.getElementById('dawTimeline');
    if (!tl) return;
    const lanes = getActiveLanes();
    const pending = getPendingLanes();
    const dur = state.sourceMeta.durationSec || 0;
    const sig = `${lanes.map((l) => `${l.key}:${l.meta}`).join('|')}__${pending.map((p) => p.key).join('|')}__z${state.timelineZoom}__d${Math.round(dur)}`;

    if (!force && sig === lastTimelineSignature) {
      syncTrackLaneStates();
      drawTimelineCanvases();
      return;
    }
    lastTimelineSignature = sig;

    const anySolo = lanes.some((l) => state.tracks[l.key]?.solo);
    const tickCount = 5 * state.timelineZoom + 1;
    const ticks = Array.from({ length: tickCount }, (_, i) => fmtTime((dur * i) / (tickCount - 1)));
    const widthPct = state.timelineZoom * 100;

    tl.innerHTML = `
      <div class="timeline-scroll-wrap" id="tlScrollWrap">
        <div class="timeline-inner" style="width:${widthPct}%">
          <div id="hoverCursorTip" class="hover-cursor-tip mono">00:00.0</div>
          <div class="ruler-row">
            <div class="ruler-corner">
              <span>${lanes.length + pending.length} 轨</span>
              <div class="zoom-group" title="缩放时间轴波形">
                ${[1, 2, 4].map((z) => `<button type="button" class="zoom-btn ${state.timelineZoom === z ? 'active' : ''}" data-zoom="${z}">${z}×</button>`).join('')}
              </div>
            </div>
            <div class="ruler-scale mono" id="rulerScale">
              ${ticks.map((t) => `<span>${t}</span>`).join('')}
            </div>
          </div>

          ${
            lanes.length === 0 && pending.length === 0
              ? `<div style="height:64px;display:flex;align-items:center;justify-content:center;color:var(--text-3);font-size:12px">
                   尚未导入音频 — 在下方拖入原唱歌曲后，将在此按阶段动态生成多轨波形
                 </div>`
              : lanes
                  .map((lane) => {
                    const tr = state.tracks[lane.key] || { solo: false, mute: false };
                    const muted = anySolo ? !tr.solo : tr.mute;
                    return `
                      <div class="track-lane ${muted ? 'muted' : ''}" data-lane="${lane.key}">
                        <div class="track-head" style="--track-color:${lane.color}">
                          <div style="min-width:0">
                            <div class="track-title">${lane.title}</div>
                            <div class="track-meta mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:108px">${lane.meta}</div>
                          </div>
                          <div class="sm-group">
                            <button type="button" class="sm-btn ${tr.solo ? 'solo-on' : ''}" data-solo="${lane.key}" title="独奏">S</button>
                            <button type="button" class="sm-btn ${tr.mute ? 'mute-on' : ''}" data-mute="${lane.key}" title="静音">M</button>
                          </div>
                        </div>
                        <div class="track-wave-cell" data-scrub="1">
                          <canvas class="track-wave-canvas" data-key="${lane.key}" data-color="${lane.color}"></canvas>
                        </div>
                      </div>`;
                  })
                  .join('') +
                pending
                  .map(
                    (pl) => `
                  <div class="track-lane pending-lane">
                    <div class="track-head" style="--track-color:${pl.color}">
                      <div style="min-width:0">
                        <div class="track-title">${pl.title}</div>
                        <div class="track-meta" style="color:${pl.color}">${pl.meta}</div>
                      </div>
                      <span class="spin-ring" style="width:12px;height:12px;color:${pl.color}"></span>
                    </div>
                    <div class="scan-lane-cell">
                      <div class="scan-beam" style="--scan-color:${pl.scan}"></div>
                      <span class="scan-label"><span class="spin-ring" style="width:11px;height:11px;color:${pl.color}"></span> GPU 正在生成「${pl.title}」音轨，完成后自动渲染真实波形...</span>
                    </div>
                  </div>`
                  )
                  .join('')
          }
        </div>
      </div>
    `;

    tl.querySelectorAll('[data-zoom]').forEach((b) => (b.onclick = () => {
      state.timelineZoom = Number(b.dataset.zoom);
      renderWorkbenchTimeline(true);
    }));
    tl.querySelectorAll('[data-solo]').forEach((b) => (b.onclick = () => {
      state.tracks[b.dataset.solo].solo = !state.tracks[b.dataset.solo].solo;
      applyLiveTrackGains();
      syncTrackLaneStates();
    }));
    tl.querySelectorAll('[data-mute]').forEach((b) => (b.onclick = () => {
      state.tracks[b.dataset.mute].mute = !state.tracks[b.dataset.mute].mute;
      applyLiveTrackGains();
      syncTrackLaneStates();
    }));

    const tip = document.getElementById('hoverCursorTip');
    const bindScrubCell = (cell) => {
      cell.onpointermove = (e) => {
        if (!dur) return;
        const rect = cell.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const sec = ratio * dur;
        if (tip) {
          tip.style.display = 'block';
          tip.style.left = `${rect.left - tl.getBoundingClientRect().left + (e.clientX - rect.left) + (document.getElementById('tlScrollWrap')?.scrollLeft || 0)}px`;
          tip.textContent = fmtTime(sec, true);
        }
        // Step 03 interactive edge drag on preview selection
        if (state.step === 3 && snippetDragMode) {
          const seg = state.snippet;
          if (snippetDragMode === 'start') {
            const endSec = seg.startSec + seg.lengthSec;
            const nextStart = Math.max(0, Math.min(endSec - 2, Math.round(sec)));
            seg.startSec = nextStart;
            seg.lengthSec = Math.min(60, Math.max(2, Math.round(endSec - nextStart)));
          } else if (snippetDragMode === 'end') {
            const nextEnd = Math.min(dur, Math.max(seg.startSec + 2, Math.round(sec)));
            seg.lengthSec = Math.min(60, Math.max(2, Math.round(nextEnd - seg.startSec)));
          } else {
            seg.startSec = Math.max(0, Math.min(Math.max(0, dur - seg.lengthSec), Math.round(sec)));
          }
          seg.dirty = true;
          updateSnippetRangeLabelInPlace();
          drawTimelineCanvases();
        } else if (state.step === 3) {
          const seg = state.snippet;
          const x1 = (seg.startSec / dur) * rect.width;
          const x2 = ((seg.startSec + seg.lengthSec) / dur) * rect.width;
          const lx = e.clientX - rect.left;
          cell.style.cursor = Math.abs(lx - x1) < 8 || Math.abs(lx - x2) < 8 ? 'ew-resize' : 'crosshair';
        }
      };
      cell.onpointerleave = () => { if (tip) tip.style.display = 'none'; };
      cell.onpointerdown = (e) => {
        if (!dur) return;
        const rect = cell.getBoundingClientRect();
        const lx = e.clientX - rect.left;
        const ratio = Math.max(0, Math.min(1, lx / rect.width));

        if (state.step === 3) {
          const seg = state.snippet;
          const x1 = (seg.startSec / dur) * rect.width;
          const x2 = ((seg.startSec + seg.lengthSec) / dur) * rect.width;
          if (Math.abs(lx - x1) < 8) snippetDragMode = 'start';
          else if (Math.abs(lx - x2) < 8) snippetDragMode = 'end';
          else {
            snippetDragMode = 'move';
            seg.startSec = Math.max(0, Math.min(Math.max(0, dur - seg.lengthSec), Math.round(ratio * dur)));
            seg.dirty = true;
            updateSnippetRangeLabelInPlace();
          }
          cell.setPointerCapture(e.pointerId);
        }

        state.playProgress = ratio;
        if (state.playing) {
          stopPlayback();
          togglePlayback();
        }
        drawTimelineCanvases();
        updateTransportUI();
      };
      cell.onpointerup = (e) => {
        if (snippetDragMode) {
          try { cell.releasePointerCapture(e.pointerId); } catch {}
          snippetDragMode = null;
        }
      };
    };

    const rEl = document.getElementById('rulerScale');
    if (rEl) bindScrubCell(rEl);
    tl.querySelectorAll('[data-scrub]').forEach(bindScrubCell);
    drawTimelineCanvases();
  }

  function updateSnippetRangeLabelInPlace() {
    const dur = state.sourceMeta.durationSec || 60;
    const chip = document.getElementById('snipRangeChip');
    if (chip) chip.textContent = `${fmtTime(state.snippet.startSec)} – ${fmtTime(Math.min(dur, state.snippet.startSec + state.snippet.lengthSec))}（${state.snippet.lengthSec}秒）`;
    const btn = document.getElementById('btnPreviewSnippet');
    if (btn && state.busyAction !== 'preview') {
      btn.innerHTML = `${ICONS.play} 试听片段（${state.snippet.lengthSec} 秒）`;
    }
    document.querySelectorAll('[data-snip-len]').forEach((b) => b.classList.toggle('active', Number(b.dataset.snipLen) === state.snippet.lengthSec));
  }

  function updateMixPreviewRangeLabelInPlace() {
    const dur = state.sourceMeta.durationSec || 60;
    const chip = document.getElementById('mixRangeChip');
    if (chip) chip.textContent = `${fmtTime(state.mixPreview.startSec)} – ${fmtTime(Math.min(dur, state.mixPreview.startSec + state.mixPreview.lengthSec))}（${state.mixPreview.lengthSec}秒）`;
    const btn = document.getElementById('btnMixPreview');
    if (btn && state.busyAction !== 'mix_preview') {
      btn.innerHTML = `${ICONS.play} ${state.mixPreview.ready && !state.mixPreview.dirty ? '重新试听混音' : `试听混音片段（${state.mixPreview.lengthSec} 秒）`}`;
    }
    document.querySelectorAll('[data-mix-len]').forEach((b) => b.classList.toggle('active', Number(b.dataset.mixLen) === state.mixPreview.lengthSec));
  }

  function renderWorkbenchInspector() {
    const box = document.getElementById('wbInspector');
    if (!box) return;
    const dur = state.sourceMeta.durationSec || 0;
    const uvrModels = state.models.filter((m) => m.engine === 'uvr5');
    const seedModels = state.models.filter((m) => m.engine === 'seedvc' && m.id !== 'seedvc-realtime');

    if (state.step === 1) {
      box.innerHTML = `
        <div class="inspector-header">
          <div>
            <h2 class="inspector-title">导入原唱音频</h2>
            <p class="inspector-sub">支持 WAV、FLAC、MP3、M4A、OGG、Opus；上传后自动创建项目并记住进度，刷新页面不丢失</p>
          </div>
          <span class="chip">${state.backendLive ? '真实接口已接通' : '离线预览模式'}</span>
        </div>

        <div id="audioDrop" class="dropzone-clean">
          <img class="dropzone-clean-bg" src="./assets/dropzone-vinyl-orb.jpg" alt="" />
          <div style="position:relative;z-index:1">
            <div style="font-size:13.5px;font-weight:500">${state.artifacts.source ? '点击或拖入新音频以替换当前原唱' : '拖入原唱音频文件，或点击从本地选取'}</div>
            <div class="mono" style="font-size:11.5px;color:var(--text-2);margin-top:4px">${state.artifacts.source ? `已上传：${state.sourceMeta.name}` : '上传后自动建立第一条「原唱母带」音轨'}</div>
          </div>
          <button class="btn" type="button" style="position:relative;z-index:1">${ICONS.upload} 选择音频</button>
          <input id="audioInput" type="file" accept=".wav,.mp3,.flac,.m4a,.ogg,.opus,audio/*" style="display:none" />
        </div>

        <div class="kv-grid">
          <div class="kv-box"><div class="kv-k">音频时长</div><div class="kv-v mono">${dur ? fmtTime(dur) : '--'}</div></div>
          <div class="kv-box"><div class="kv-k">采样率</div><div class="kv-v mono">${state.sourceMeta.sampleRate}</div></div>
          <div class="kv-box"><div class="kv-k">声道</div><div class="kv-v">${state.sourceMeta.channels}</div></div>
          <div class="kv-box"><div class="kv-k">文件体积</div><div class="kv-v mono">${state.sourceMeta.sizeMb}</div></div>
        </div>

        <div style="display:flex;justify-content:flex-end;margin-top:auto">
          <button class="btn btn-primary" id="btnNext" type="button" ${state.artifacts.source ? '' : 'disabled'}>下一步：分离人声 ${ICONS.arrowRight}</button>
        </div>
      `;

      const drop = document.getElementById('audioDrop');
      const inp = document.getElementById('audioInput');
      drop.onclick = () => inp.click();
      inp.onchange = (e) => handleSourceUpload(e.target.files[0]);
      drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('dragover'); };
      drop.ondragleave = () => drop.classList.remove('dragover');
      drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('dragover'); handleSourceUpload(e.dataTransfer.files[0]); };
      document.getElementById('btnNext').onclick = () => { state.step = 2; renderWorkbenchStepBar(); renderWorkbenchInspector(); drawTimelineCanvases(); };
    } else if (state.step === 2) {
      const modelOptions = uvrModels.length
        ? uvrModels.map((m) => `<option value="${m.id}" ${state.sep.model === m.id ? 'selected' : ''}>${m.name}（${(m.size_bytes / 1024 / 1024).toFixed(0)} MB）</option>`).join('')
        : `<option value="bs-roformer">BS-RoFormer</option><option value="uvr-mdx-net-inst-hq-5">UVR-MDX-NET-Inst_HQ_5</option>`;
      const hasSep = Boolean(state.artifacts.vocals && state.artifacts.instrumental);
      box.innerHTML = `
        <div class="inspector-header">
          <div>
            <h2 class="inspector-title">UVR5 人声与伴奏分离</h2>
            <p class="inspector-sub">调用本地 audio-separator 执行 GPU 推理，分离完成后上方动态长出「人声干声」与「纯净伴奏」</p>
          </div>
          <span class="chip mono">${state.sep.model}</span>
        </div>

        <div style="display:grid;grid-template-columns:1.1fr 1fr;gap:12px">
          <div class="surface" style="padding:12px">
            <div style="font-size:11.5px;color:var(--text-2);margin-bottom:7px">分离模型</div>
            <select id="selSep" class="field-select">${modelOptions}</select>
          </div>
          <div class="surface" style="padding:12px">
            <div style="font-size:11.5px;color:var(--text-2);margin-bottom:7px">质量预设</div>
            <div class="seg" style="width:100%">
              ${[['vocal_quality', '母带人声'], ['fast_preview', '极速预览'], ['karaoke_clean', '纯净伴奏']]
                .map(([k, l]) => `<button type="button" class="seg-item ${state.sep.preset === k ? 'active' : ''}" data-preset="${k}" style="flex:1;justify-content:center">${l}</button>`)
                .join('')}
            </div>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <label class="surface" style="padding:11px 13px;display:flex;justify-content:space-between;align-items:center;cursor:pointer">
            <span>开启去混响</span><input type="checkbox" id="chkDereverb" ${state.sep.dereverb ? 'checked' : ''} />
          </label>
          <label class="surface" style="padding:11px 13px;display:flex;justify-content:space-between;align-items:center;cursor:pointer">
            <span>开启底噪抑制</span><input type="checkbox" id="chkDenoise" ${state.sep.denoise ? 'checked' : ''} />
          </label>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:auto">
          ${
            state.busyAction === 'separation'
              ? `<span style="font-size:12px;color:var(--tungsten);display:inline-flex;align-items:center;gap:7px"><span class="spin-ring"></span>正在分离人声与伴奏...</span>
                 <button class="btn btn-accent" type="button" disabled><span class="spin-ring"></span> 正在分离 · <span id="liveBtnElapsed" class="mono">${state.job.elapsed.toFixed(1)}s</span></button>`
              : !hasSep || state.sepDirty
              ? `<span style="font-size:12px;color:var(--text-3)">${!state.artifacts.source ? '请先在第 01 步上传原唱' : state.sepDirty ? '分离参数已修改，请重新分离' : '点击开始提取无损人声与伴奏'}</span>
                 <button class="btn btn-accent" id="btnDoSep" type="button" ${state.artifacts.source && !state.busyAction ? '' : 'disabled'}>开始分离人声</button>`
              : `<button class="btn" id="btnDoSep" type="button" ${state.busyAction ? 'disabled' : ''}>${ICONS.refresh} 重新分离</button>
                 <button class="btn btn-primary" id="btnNext" type="button">下一步：选择音色 ${ICONS.arrowRight}</button>`
          }
        </div>
      `;

      box.querySelectorAll('[data-preset]').forEach((b) => (b.onclick = () => { state.sep.preset = b.dataset.preset; state.sepDirty = true; renderWorkbenchInspector(); }));
      document.getElementById('selSep').onchange = (e) => { state.sep.model = e.target.value; state.sepDirty = true; renderWorkbenchInspector(); };
      document.getElementById('chkDereverb').onchange = (e) => { state.sep.dereverb = e.target.checked; state.sepDirty = true; renderWorkbenchInspector(); };
      document.getElementById('chkDenoise').onchange = (e) => { state.sep.denoise = e.target.checked; state.sepDirty = true; renderWorkbenchInspector(); };
      const doSep = document.getElementById('btnDoSep');
      if (doSep) doSep.onclick = handleSeparation;
      const nxt = document.getElementById('btnNext');
      if (nxt) nxt.onclick = () => { state.step = 3; renderWorkbenchStepBar(); renderWorkbenchInspector(); drawTimelineCanvases(); };
    } else if (state.step === 3) {
      const seedModelOptions = seedModels.length
        ? seedModels.map((m) => `<option value="${m.id}" ${state.seedvc.voiceModelId === m.id ? 'selected' : ''}>${m.name}（${(m.sample_rate / 1000).toFixed(1)} kHz · ${m.id === 'seedvc-base-f0' ? '歌声 F0 推荐' : '轻量快速'}）</option>`).join('')
        : `<option value="seedvc-base-f0">Seed-VC Whisper Base F0（44.1 kHz）</option><option value="seedvc-small-wavenet">Seed-VC Whisper Small（22.1 kHz）</option>`;

      const vaultBar = state.referenceVault.length
        ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
             <span style="font-size:11px;color:var(--text-3)">音色库快捷复用：</span>
             ${state.referenceVault
               .slice(0, 5)
               .map((v) => `<button type="button" class="btn" data-reuse-ref="${v.artifactId}" style="height:24px;padding:0 9px;font-size:11px" title="${v.filename}">${v.pinned ? '★ ' : ''}${v.displayName} (${v.durationSec}s)</button>`)
               .join('')}
           </div>`
        : '';

      box.innerHTML = `
        <div class="inspector-header">
          <div>
            <h2 class="inspector-title">选择变声引擎与参考样本</h2>
            <p class="inspector-sub">上传、录制或一键复用历史参考干声 → 在上方时间轴拖拽选段试听 → 满意后变换整首</p>
          </div>
          <div class="seg">
            <button type="button" class="seg-item ${state.engine === 'seedvc' ? 'active' : ''}" data-eng="seedvc">Seed-VC 零样本</button>
            <button type="button" class="seg-item ${state.engine === 'rvc' ? 'active' : ''}" data-eng="rvc">RVC（预留）</button>
          </div>
        </div>

        ${
          state.engine === 'rvc'
            ? `<div class="surface" style="padding:14px;color:var(--text-2)">当前后端优先启用 Seed-VC 真实推理，RVC 契约已预留。</div>`
            : `
          <div id="refSampleBox" class="surface" style="padding:11px 13px;border-color:${state.artifacts.reference ? 'var(--tungsten)' : 'var(--line-2)'};display:flex;flex-direction:column;gap:9px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:8px">
                <span style="font-size:12.5px;font-weight:600">目标参考音频样本</span>
                <span class="chip">${state.artifacts.reference ? '已上传至后端' : '必填 · 推荐 5–15 秒干声'}</span>
              </div>
              <div style="display:flex;gap:6px">
                <button id="btnUploadRef" class="btn" type="button" style="height:26px;font-size:12px">${ICONS.upload} 上传参考样本</button>
                <button id="btnRecordRef" class="btn ${state.seedvc.recording ? 'btn-danger' : ''}" type="button" style="height:26px;font-size:12px">
                  ${ICONS.mic} ${state.seedvc.recording ? `停止 (<span id="refRecTimer" class="mono">${state.seedvc.recSec.toFixed(1)}s</span>)` : '录制干声'}
                </button>
                <input id="refFileInput" type="file" accept=".wav,.mp3,.flac,.m4a,.ogg,.opus,audio/*" style="display:none" />
              </div>
            </div>

            ${
              state.seedvc.refName
                ? `
              <div class="surface-well" style="padding:8px 10px;display:grid;grid-template-columns:auto minmax(140px,1fr) auto;align-items:center;gap:10px">
                <button id="btnPlayRef" class="t-btn ${state.seedvc.playingRef ? 'playing' : ''}" type="button" style="width:26px;height:26px;border:1px solid var(--line-2);border-radius:5px">
                  ${state.seedvc.playingRef ? ICONS.pause : ICONS.play}
                </button>
                <div style="min-width:0">
                  <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:3px">
                    <span style="font-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${state.seedvc.refName}</span>
                    <span class="mono" style="font-size:10.5px;color:var(--text-3);white-space:nowrap">${state.seedvc.refDurationSec} 秒 · ${state.seedvc.refSampleRate}</span>
                  </div>
                  <canvas id="refMiniWave" style="width:100%;height:26px;display:block"></canvas>
                </div>
                <button id="btnClearRef" class="btn btn-ghost" type="button" style="height:26px;padding:0 6px" title="重新选择">${ICONS.trash}</button>
              </div>`
                : `
              <div id="refDropArea" class="surface-well" style="padding:9px 12px;border-style:dashed;border-color:var(--line-2);display:flex;align-items:center;justify-content:space-between;cursor:pointer;font-size:12px;color:var(--text-2)">
                <span>拖入目标干声（WAV / MP3 / FLAC）或点下方一键复用历史参考音色</span>
                <span class="mono" style="font-size:11px;color:var(--text-3)">点击或拖拽</span>
              </div>`
            }
            ${vaultBar}
          </div>

          <div style="display:grid;grid-template-columns:1.2fr 1fr;gap:10px;align-items:center">
            <div class="surface" style="padding:9px 12px">
              <div style="font-size:11px;color:var(--text-3);margin-bottom:4px">Seed-VC 推理权重</div>
              <select id="selSeedModel" class="field-select">${seedModelOptions}</select>
            </div>
            <label class="surface" style="padding:10px 13px;display:flex;justify-content:space-between;align-items:center;cursor:pointer;height:100%">
              <span style="font-size:12.5px">自动音高匹配（Auto F0）</span>
              <input type="checkbox" id="chkAutoF0" ${state.seedvc.autoF0 ? 'checked' : ''} />
            </label>
          </div>

          <div class="surface-well knob-grid">
            ${knobHtml({ id: 'sSteps', label: '扩散步数', value: state.seedvc.steps, min: 10, max: 100, step: 5, defVal: 30, color: '#61aed6', format: (v) => `${v} 步` })}
            ${knobHtml({ id: 'sPitch', label: '半音升降', value: state.seedvc.pitch, min: -12, max: 12, step: 1, defVal: 0, color: '#d99b43', format: (v) => `${v > 0 ? '+' : ''}${v} 半音` })}
            ${knobHtml({ id: 'sLen', label: '语速缩放', value: state.seedvc.length, min: 0.7, max: 1.3, step: 0.05, defVal: 1.0, color: '#9589c4', format: (v) => `${v.toFixed(2)}×` })}
            ${knobHtml({ id: 'sCfg', label: '引导强度 CFG', value: state.seedvc.cfgRate, min: 0, max: 1.5, step: 0.05, defVal: 0.7, color: '#72b8a8', format: (v) => v.toFixed(2) })}
          </div>

          <div class="surface" style="padding:10px 12px;display:flex;flex-direction:column;gap:8px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:7px">
                <span style="font-size:12px;font-weight:600">片段快速试听</span>
                <span id="snipRangeChip" class="chip mono" title="在上方时间轴可直接点击或拖动左右边界调整区间">${fmtTime(state.snippet.startSec)} – ${fmtTime(Math.min(dur || 60, state.snippet.startSec + state.snippet.lengthSec))}（${state.snippet.lengthSec}秒）</span>
                <div class="seg">
                  ${[5, 10, 15].map((s) => `<button type="button" class="seg-item mono ${state.snippet.lengthSec === s ? 'active' : ''}" data-snip-len="${s}" style="height:20px;padding:0 7px;font-size:11px">${s}秒</button>`).join('')}
                </div>
              </div>
              <button id="btnPreviewSnippet" class="btn ${state.busyAction === 'preview' ? 'btn-accent' : ''}" type="button" style="height:26px;font-size:12px" ${state.artifacts.vocals && state.artifacts.reference && !state.busyAction ? '' : 'disabled'}>
                ${
                  state.busyAction === 'preview'
                    ? `<span class="spin-ring"></span> 试听生成中 · <span id="liveBtnElapsed" class="mono">${state.job.elapsed.toFixed(1)}s</span>`
                    : `${ICONS.play} ${state.snippet.ready && !state.snippet.dirty ? '重新试听片段' : `试听片段（${state.snippet.lengthSec} 秒）`}`
                }
              </button>
            </div>

            ${
              state.snippet.ready
                ? `
              <div class="surface-well" style="padding:8px 11px;display:flex;align-items:center;gap:10px">
                <button id="btnPlaySnip" class="t-btn ${state.snippet.playing ? 'playing' : ''}" type="button" style="width:26px;height:26px;border:1px solid var(--line-2);border-radius:5px">
                  ${state.snippet.playing ? ICONS.pause : ICONS.play}
                </button>
                <div class="seg">
                  <button type="button" class="seg-item ${state.snippet.ab === 'source' ? 'active' : ''}" data-snip-ab="source" style="height:22px;padding:0 8px;font-size:11.5px">原唱片段</button>
                  <button type="button" class="seg-item ${state.snippet.ab === 'original' ? 'active' : ''}" data-snip-ab="original" style="height:22px;padding:0 8px;font-size:11.5px">A · 人声干声</button>
                  <button type="button" class="seg-item ${state.snippet.ab === 'converted' ? 'active' : ''}" data-snip-ab="converted" style="height:22px;padding:0 8px;font-size:11.5px">B · 变声试听</button>
                </div>
                <div style="flex:1;min-width:60px">
                  <div class="hair-bar" style="height:4px"><div id="snipProgBar" class="hair-bar-fill" style="width:${Math.round(state.snippet.progress * 100)}%;background:${state.snippet.ab === 'converted' ? 'var(--tungsten)' : 'var(--steel)'}"></div></div>
                </div>
                <span class="mono" style="font-size:11px;color:${state.snippet.dirty ? 'var(--tungsten)' : 'var(--green)'}">${state.snippet.dirty ? '参数已变动' : '已就绪'}</span>
              </div>`
                : ''
            }
          </div>`
        }

        <div id="convFooterBar" style="display:flex;justify-content:space-between;align-items:center;margin-top:auto"></div>
      `;

      box.querySelectorAll('[data-eng]').forEach((b) => (b.onclick = () => { state.engine = b.dataset.eng; renderWorkbenchInspector(); }));
      const refInput = document.getElementById('refFileInput');
      const btnUpRef = document.getElementById('btnUploadRef');
      const refDrop = document.getElementById('refDropArea');
      const refBox = document.getElementById('refSampleBox');
      if (refInput && btnUpRef) { btnUpRef.onclick = () => refInput.click(); refInput.onchange = (e) => handleReferenceUpload(e.target.files[0]); }
      if (refDrop && refInput) refDrop.onclick = () => refInput.click();
      if (refBox) {
        refBox.ondragover = (e) => { e.preventDefault(); refBox.style.borderColor = 'var(--tungsten)'; };
        refBox.ondragleave = () => { refBox.style.borderColor = state.artifacts.reference ? 'var(--tungsten)' : 'var(--line-2)'; };
        refBox.ondrop = (e) => { e.preventDefault(); handleReferenceUpload(e.dataTransfer.files[0]); };
      }
      box.querySelectorAll('[data-reuse-ref]').forEach((b) => (b.onclick = () => {
        const item = state.referenceVault.find((x) => x.artifactId === b.dataset.reuseRef);
        if (item) reuseVaultReferenceInCurrentProject(item);
      }));

      const btnRecRef = document.getElementById('btnRecordRef');
      if (btnRecRef) btnRecRef.onclick = toggleRefRecording;
      const btnPlayRef = document.getElementById('btnPlayRef');
      if (btnPlayRef) btnPlayRef.onclick = toggleRefPlayback;
      const btnClearRef = document.getElementById('btnClearRef');
      if (btnClearRef) btnClearRef.onclick = () => {
        stopRefPlayback();
        state.artifacts.reference = null;
        state.audioData.reference = { buffer: null, peaks: null };
        state.seedvc.refName = '';
        state.snippet.ready = false;
        renderWorkbenchInspector();
      };

      const selSeed = document.getElementById('selSeedModel');
      if (selSeed) selSeed.onchange = (e) => { state.seedvc.voiceModelId = e.target.value; state.convDirty = true; state.snippet.dirty = true; renderConvFooter(); };
      const chkAutoF0 = document.getElementById('chkAutoF0');
      if (chkAutoF0) chkAutoF0.onchange = (e) => { state.seedvc.autoF0 = e.target.checked; state.convDirty = true; state.snippet.dirty = true; renderConvFooter(); };

      box.querySelectorAll('[data-snip-len]').forEach((b) => (b.onclick = () => {
        state.snippet.lengthSec = Number(b.dataset.snipLen);
        state.snippet.dirty = true;
        updateSnippetRangeLabelInPlace();
        drawTimelineCanvases(); // Zero DOM rebuild!
      }));
      const btnPrevSnip = document.getElementById('btnPreviewSnippet');
      if (btnPrevSnip) btnPrevSnip.onclick = handleSnippetPreview;
      const btnPlaySnip = document.getElementById('btnPlaySnip');
      if (btnPlaySnip) btnPlaySnip.onclick = () => toggleSnippetPlayback();
      box.querySelectorAll('[data-snip-ab]').forEach((b) => (b.onclick = () => {
        const wasPlaying = state.snippet.playing;
        const curProg = state.snippet.progress;
        state.snippet.ab = b.dataset.snipAb;
        if (wasPlaying) toggleSnippetPlayback(curProg);
        else syncSnippetPlayerUI();
      }));

      const renderConvFooter = () => {
        const bar = document.getElementById('convFooterBar');
        if (!bar) return;
        const canConvert = state.engine === 'seedvc' && Boolean(state.artifacts.vocals && state.artifacts.reference) && !state.busyAction;
        if (state.busyAction === 'conversion') {
          bar.innerHTML = `
            <span style="font-size:12px;color:var(--tungsten);display:inline-flex;align-items:center;gap:7px"><span class="spin-ring"></span>Seed-VC 正在推理整首歌曲...</span>
            <button class="btn btn-accent" type="button" disabled><span class="spin-ring"></span> 正在变换整首 · <span id="liveBtnElapsed" class="mono">${state.job.elapsed.toFixed(1)}s</span></button>`;
        } else if (!state.artifacts.converted_vocal || state.convDirty) {
          const hint = !state.artifacts.vocals ? '请先在第 02 步分离人声' : !state.artifacts.reference ? '请先上传、录制或复用一段参考音频' : '可先试听片段确认效果，再执行整首变换';
          bar.innerHTML = `
            <span style="font-size:12px;color:var(--text-3)">${hint}</span>
            <button class="btn btn-accent" id="btnDoConvert" type="button" ${canConvert ? '' : 'disabled'}>变换整首人声</button>`;
        } else {
          bar.innerHTML = `
            <div style="display:flex;align-items:center;gap:10px">
              <button class="btn" id="btnDoConvert" type="button" ${state.busyAction ? 'disabled' : ''}>${ICONS.refresh} 重新变换整首</button>
              <span style="font-size:11.5px;color:var(--text-3)">整首变声已完成</span>
            </div>
            <button class="btn btn-primary" id="btnNextConv" type="button">继续对比试听 ${ICONS.arrowRight}</button>`;
        }
        const dc = document.getElementById('btnDoConvert');
        if (dc) dc.onclick = handleFullConversion;
        const nc = document.getElementById('btnNextConv');
        if (nc) nc.onclick = () => { state.step = 4; renderWorkbenchStepBar(); renderWorkbenchInspector(); drawTimelineCanvases(); };
      };
      renderConvFooter();

      const markDirty = () => { state.snippet.dirty = true; if (!state.convDirty) { state.convDirty = true; renderConvFooter(); } };
      bindKnobs({
        sSteps: { get: () => state.seedvc.steps, set: (v) => { state.seedvc.steps = v; markDirty(); }, format: (v) => `${v} 步` },
        sPitch: { get: () => state.seedvc.pitch, set: (v) => { state.seedvc.pitch = v; markDirty(); }, format: (v) => `${v > 0 ? '+' : ''}${v} 半音` },
        sLen: { get: () => state.seedvc.length, set: (v) => { state.seedvc.length = v; markDirty(); }, format: (v) => `${v.toFixed(2)}×` },
        sCfg: { get: () => state.seedvc.cfgRate, set: (v) => { state.seedvc.cfgRate = v; markDirty(); }, format: (v) => v.toFixed(2) },
      });
      drawRefMiniWave();
    } else if (state.step === 4) {
      const abLabelMap = { source: '原唱母带', original: 'A · 原始人声干声', converted: 'B · 变声人声干声', mix_preview: '变声人声 + 纯净伴奏' };
      box.innerHTML = `
        <div class="inspector-header">
          <div>
            <h2 class="inspector-title">人声 A/B 对比试听</h2>
            <p class="inspector-sub">播放中点击或按数字键 1 / 2 / 3 / 4 零闪动无缝切换原唱、原始干声、变声干声与混音预览</p>
          </div>
          <div class="seg">
            <button type="button" class="seg-item ${state.abMode === 'source' ? 'active' : ''}" data-ab="source">1 原唱</button>
            <button type="button" class="seg-item ${state.abMode === 'original' ? 'active' : ''}" data-ab="original">2 原始干声</button>
            <button type="button" class="seg-item ${state.abMode === 'converted' ? 'active' : ''}" data-ab="converted">3 变声干声</button>
            <button type="button" class="seg-item ${state.abMode === 'mix_preview' ? 'active' : ''}" data-ab="mix_preview">4 变声+伴奏</button>
          </div>
        </div>

        ${
          !state.artifacts.converted_vocal
            ? `<div class="surface" style="padding:14px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px">
                 <span style="color:var(--text-2)">尚未生成整首「变声人声」音轨，请先在第 03 步运行「变换整首人声」。</span>
                 <button class="btn btn-primary" id="btnBack3" type="button">前往第 03 步</button>
               </div>`
            : `<div class="kv-grid">
                 <div class="kv-box"><div class="kv-k">当前监听模式</div><div id="abCurrentModeLabel" class="kv-v">${abLabelMap[state.abMode] || '变声干声'}</div></div>
                 <div class="kv-box"><div class="kv-k">变声文件</div><div class="kv-v mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${state.artifacts.converted_vocal.filename}</div></div>
                 <div class="kv-box"><div class="kv-k">采样率</div><div class="kv-v mono">${state.artifacts.converted_vocal.sample_rate ? `${(state.artifacts.converted_vocal.sample_rate / 1000).toFixed(1)} kHz` : '44.1 kHz'}</div></div>
                 <div class="kv-box"><div class="kv-k">时长</div><div class="kv-v mono">${state.artifacts.converted_vocal.duration_ms ? fmtTime(state.artifacts.converted_vocal.duration_ms / 1000) : fmtTime(dur)}</div></div>
               </div>

               <div style="display:flex;justify-content:space-between;margin-top:auto">
                 <div style="display:flex;gap:8px">
                   <button class="btn" id="btnBack3" type="button">${ICONS.refresh} 返回调整参数</button>
                   <a class="btn" href="${artifactDownloadUrl(state.artifacts.converted_vocal.id)}" download="${state.artifacts.converted_vocal.filename}" style="text-decoration:none">${ICONS.download} 下载变声干声</a>
                 </div>
                 <button class="btn btn-primary" id="btnNext" type="button">下一步：混音导出 ${ICONS.arrowRight}</button>
               </div>`
        }
      `;
      box.querySelectorAll('[data-ab]').forEach((b) => (b.onclick = () => { applyMonitoringPreset(b.dataset.ab); syncTrackLaneStates(); }));
      const b3 = document.getElementById('btnBack3');
      if (b3) b3.onclick = () => { state.step = 3; renderWorkbenchStepBar(); renderWorkbenchInspector(); drawTimelineCanvases(); };
      const nxt = document.getElementById('btnNext');
      if (nxt) nxt.onclick = () => { state.step = 5; renderWorkbenchStepBar(); renderWorkbenchInspector(); drawTimelineCanvases(); };
    } else {
      const cV = state.mixControls.vocal_gain_db || { min: -24, max: 24, step: 0.5 };
      const cI = state.mixControls.instrumental_gain_db || { min: -24, max: 24, step: 0.5 };
      const cCl = state.mixControls.clarity || { min: 0, max: 1, step: 0.01 };
      const cNa = state.mixControls.naturalness || { min: 0, max: 1, step: 0.01 };
      const cDu = state.mixControls.ducking_db || { min: 0, max: 12, step: 0.5 };
      const canMix = Boolean(state.artifacts.instrumental && (state.artifacts.converted_vocal || state.artifacts.vocals));

      box.innerHTML = `
        <div class="inspector-header">
          <div>
            <h2 class="inspector-title">人声优化与混音导出</h2>
            <p class="inspector-sub">支持整首实时边播边调：点下方播放全曲，切换预设或拖动滑杆/旋钮均为 0 延迟实时生效，调满意后一键导出成品</p>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <div class="seg" title="实时对比优化效果与未处理原始双轨直混">
              <button type="button" class="seg-item ${state.mix.liveOptimize ? 'active' : ''}" data-live-opt="on">实时优化生效</button>
              <button type="button" class="seg-item ${!state.mix.liveOptimize ? 'active' : ''}" data-live-opt="off">原始直混对比</button>
            </div>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-2);cursor:pointer">
              <input type="checkbox" id="chkAutoLoud" ${state.mix.autoLoud ? 'checked' : ''} /> 自动响度
            </label>
          </div>
        </div>

        <div class="mix-preset-grid">
          ${state.mixPresets
            .map((p) => {
              const active = state.mix.preset === p.id;
              return `
                <button type="button" class="mix-preset-card ${active ? 'active' : ''}" data-mix-preset="${p.id}">
                  <div class="mix-preset-title">
                    <span>${p.name}</span>
                    ${active ? '<span class="status-dot"></span>' : ''}
                  </div>
                  <div class="mix-preset-desc">${p.description}</div>
                </button>`;
            })
            .join('')}
        </div>

        <div class="surface" style="padding:11px 13px;display:flex;flex-direction:column;gap:11px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <span style="font-size:12px;font-weight:600;color:var(--text-1)">人声融合精调</span>
            <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-2);cursor:pointer">
                <input type="checkbox" id="chkAutoBalance" ${state.mix.autoBalance ? 'checked' : ''} /> 自动音量平衡
              </label>
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-2);cursor:pointer">
                <input type="checkbox" id="chkMusicDuck" ${state.mix.musicDucking ? 'checked' : ''} /> 音乐自动退后
              </label>
            </div>
          </div>

          <div class="fusion-slider-grid">
            <div class="fusion-slider-item">
              <div class="fusion-slider-head">
                <span>人声清晰度</span>
                <span id="valClarity" class="mono" style="color:var(--text-1)">${Math.round(state.mix.clarity * 100)}%</span>
              </div>
              <input id="rngClarity" type="range" min="${cCl.min}" max="${cCl.max}" step="${cCl.step}" value="${state.mix.clarity}" />
            </div>

            <div class="fusion-slider-item">
              <div class="fusion-slider-head">
                <span>自然空间感</span>
                <span id="valNatural" class="mono" style="color:var(--text-1)">${Math.round(state.mix.naturalness * 100)}%</span>
              </div>
              <input id="rngNatural" type="range" min="${cNa.min}" max="${cNa.max}" step="${cNa.step}" value="${state.mix.naturalness}" />
            </div>

            <div id="duckWrap" class="fusion-slider-item ${state.mix.musicDucking ? '' : 'is-disabled'}">
              <div class="fusion-slider-head">
                <span>伴奏退后深度</span>
                <span id="valDuckDb" class="mono" style="color:var(--text-1)">${state.mix.duckingDb.toFixed(1)} dB</span>
              </div>
              <input id="rngDuckDb" type="range" min="${cDu.min}" max="${cDu.max}" step="${cDu.step}" value="${state.mix.duckingDb}" ${state.mix.musicDucking ? '' : 'disabled'} />
            </div>
          </div>
        </div>

        <div class="surface-well knob-grid">
          ${knobHtml({ id: 'mVoc', label: '人声增益', value: state.mix.vocalDb, min: cV.min, max: cV.max, step: cV.step, defVal: 0, color: '#d99b43', format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB` })}
          ${knobHtml({ id: 'mInst', label: '伴奏增益', value: state.mix.instDb, min: cI.min, max: cI.max, step: cI.step, defVal: 0, color: '#61aed6', format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB` })}
          ${knobHtml({ id: 'mIn', label: '淡入时长', value: state.mix.fadeIn, min: 0, max: 3000, step: 100, defVal: 0, color: '#9589c4', format: (v) => `${v} ms` })}
          ${knobHtml({ id: 'mOut', label: '淡出时长', value: state.mix.fadeOut, min: 0, max: 5000, step: 100, defVal: 0, color: '#9589c4', format: (v) => `${v} ms` })}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1.2fr;gap:12px">
          <div class="surface" style="padding:10px 12px">
            <div style="font-size:11.5px;color:var(--text-2);margin-bottom:7px">输出格式</div>
            <div class="seg" style="width:100%">
              <button type="button" class="seg-item ${state.mix.format === 'wav' ? 'active' : ''}" data-fmt="wav" style="flex:1;justify-content:center">WAV 无损母带</button>
              <button type="button" class="seg-item ${state.mix.format === 'mp3' ? 'active' : ''}" data-fmt="mp3" style="flex:1;justify-content:center">MP3</button>
            </div>
          </div>
          <div class="surface" style="padding:10px 12px">
            <div style="font-size:11.5px;color:var(--text-2);margin-bottom:7px">输出采样率</div>
            <div class="seg" style="width:100%">
              <button type="button" class="seg-item mono ${state.mix.sr === 22050 ? 'active' : ''}" data-sr="22050" style="flex:1;justify-content:center">22.05 kHz</button>
              <button type="button" class="seg-item mono ${state.mix.sr === 44100 ? 'active' : ''}" data-sr="44100" style="flex:1;justify-content:center">44.1 kHz</button>
              <button type="button" class="seg-item mono ${state.mix.sr === 48000 ? 'active' : ''}" data-sr="48000" style="flex:1;justify-content:center">48.0 kHz</button>
            </div>
          </div>
        </div>

        <div id="mixExportFooter" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-top:auto"></div>
      `;

      const renderMixFooter = () => {
        const footer = document.getElementById('mixExportFooter');
        if (!footer) return;
        const fmtUpper = state.mix.format.toUpperCase();
        const srK = `${(state.mix.sr / 1000).toFixed(state.mix.sr === 22050 ? 2 : 1)} kHz`;
        const mixArt = state.artifacts.mix;
        const artFmt = mixArt?.filename?.toLowerCase().endsWith('.mp3') ? 'mp3' : 'wav';
        const artSr = mixArt?.sample_rate || 44100;
        const artSrK = `${(artSr / 1000).toFixed(artSr === 22050 ? 2 : 1)} kHz`;
        const formatChanged = Boolean(mixArt && (artFmt !== state.mix.format || artSr !== state.mix.sr));

        footer.innerHTML = `
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            ${
              mixArt
                ? `<a class="btn" href="${artifactDownloadUrl(mixArt.id)}" download="${mixArt.filename}" style="text-decoration:none">${ICONS.download} ${formatChanged ? '下载上次成品' : '下载最终成品'}（${mixArt.filename} · ${artSrK}）</a>`
                : `<span style="font-size:12px;color:var(--text-3)">将使用「${state.artifacts.converted_vocal ? '变声人声' : '原始人声'}」与「纯净伴奏」执行优化混音</span>`
            }
            ${
              formatChanged
                ? `<span style="font-size:11.5px;color:var(--tungsten)">已改选 ${fmtUpper} · ${srK}，点击右侧按钮重新导出</span>`
                : ''
            }
          </div>
          <button class="btn ${state.busyAction === 'mix' ? 'btn-accent' : 'btn-primary'}" id="btnExport" type="button" ${canMix && !state.busyAction ? '' : 'disabled'}>
            ${
              state.busyAction === 'mix'
                ? `<span class="spin-ring"></span> 正在导出 ${fmtUpper} · <span id="liveBtnElapsed" class="mono">${state.job.elapsed.toFixed(1)}s</span>`
                : `${ICONS.download} 混音并导出 ${fmtUpper}（${srK}）`
            }
          </button>
        `;
        const btnExp = document.getElementById('btnExport');
        if (btnExp) btnExp.onclick = handleMixing;
      };
      renderMixFooter();

      const markMixDirty = () => {
        state.mixPreview.dirty = true;
        ensureLiveMixMonitoring();
        applyLiveMixDSP();
      };
      box.querySelectorAll('[data-live-opt]').forEach((b) => (b.onclick = () => {
        state.mix.liveOptimize = b.dataset.liveOpt === 'on';
        box.querySelectorAll('[data-live-opt]').forEach((x) => x.classList.toggle('active', (x.dataset.liveOpt === 'on') === state.mix.liveOptimize));
        ensureLiveMixMonitoring();
        applyLiveMixDSP();
        toast(state.mix.liveOptimize ? '已开启整首实时人声优化' : '已切至原始双轨直混（Bypass 对比）');
      }));
      box.querySelectorAll('[data-mix-preset]').forEach((b) => (b.onclick = () => applyMixPreset(b.dataset.mixPreset)));
      document.getElementById('chkAutoLoud').onchange = (e) => { state.mix.autoLoud = e.target.checked; state.mixPreview.dirty = true; };
      document.getElementById('chkAutoBalance').onchange = (e) => { state.mix.autoBalance = e.target.checked; markMixDirty(); };
      document.getElementById('chkMusicDuck').onchange = (e) => {
        state.mix.musicDucking = e.target.checked;
        markMixDirty();
        const wrap = document.getElementById('duckWrap');
        const rng = document.getElementById('rngDuckDb');
        if (wrap) wrap.classList.toggle('is-disabled', !state.mix.musicDucking);
        if (rng) rng.disabled = !state.mix.musicDucking;
      };
      document.getElementById('rngClarity').oninput = (e) => {
        state.mix.clarity = Number(e.target.value);
        document.getElementById('valClarity').textContent = `${Math.round(state.mix.clarity * 100)}%`;
        markMixDirty();
      };
      document.getElementById('rngNatural').oninput = (e) => {
        state.mix.naturalness = Number(e.target.value);
        document.getElementById('valNatural').textContent = `${Math.round(state.mix.naturalness * 100)}%`;
        markMixDirty();
      };
      document.getElementById('rngDuckDb').oninput = (e) => {
        state.mix.duckingDb = Number(e.target.value);
        document.getElementById('valDuckDb').textContent = `${state.mix.duckingDb.toFixed(1)} dB`;
        markMixDirty();
      };

      box.querySelectorAll('[data-mix-len]').forEach((b) => (b.onclick = () => {
        state.mixPreview.lengthSec = Number(b.dataset.mixLen);
        state.mixPreview.dirty = true;
        updateMixPreviewRangeLabelInPlace();
        drawTimelineCanvases();
      }));
      const btnMixPrev = document.getElementById('btnMixPreview');
      if (btnMixPrev) btnMixPrev.onclick = handleMixPreview;
      const btnPlayMixPrev = document.getElementById('btnPlayMixPrev');
      if (btnPlayMixPrev) btnPlayMixPrev.onclick = () => toggleMixPreviewPlayback();
      box.querySelectorAll('[data-mix-ab]').forEach((b) => (b.onclick = () => {
        const wasPlaying = state.mixPreview.playing;
        const curProg = state.mixPreview.progress;
        state.mixPreview.ab = b.dataset.mixAb;
        if (wasPlaying) toggleMixPreviewPlayback(curProg);
        else syncMixPreviewPlayerUI();
      }));

      box.querySelectorAll('[data-fmt]').forEach((b) => (b.onclick = () => {
        state.mix.format = b.dataset.fmt;
        box.querySelectorAll('[data-fmt]').forEach((x) => x.classList.toggle('active', x.dataset.fmt === state.mix.format));
        renderMixFooter();
      }));
      box.querySelectorAll('[data-sr]').forEach((b) => (b.onclick = () => {
        state.mix.sr = Number(b.dataset.sr);
        box.querySelectorAll('[data-sr]').forEach((x) => x.classList.toggle('active', Number(x.dataset.sr) === state.mix.sr));
        renderMixFooter();
      }));
      bindKnobs({
        mVoc: { get: () => state.mix.vocalDb, set: (v) => syncGainControls('vocal', v), format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB` },
        mInst: { get: () => state.mix.instDb, set: (v) => syncGainControls('inst', v), format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB` },
        mIn: { get: () => state.mix.fadeIn, set: (v) => { state.mix.fadeIn = v; markMixDirty(); }, format: (v) => `${v} ms` },
        mOut: { get: () => state.mix.fadeOut, set: (v) => { state.mix.fadeOut = v; markMixDirty(); }, format: (v) => `${v} ms` },
      });
    }
  }

  function renderWorkbenchAll() {
    if (state.page !== 'workbench') return;
    const stage = document.getElementById('stage');
    if (!wbMounted) mountWorkbenchShell(stage);
    renderWorkbenchProjectBar();
    renderWorkbenchStepBar();
    renderWorkbenchBanner();
    renderWorkbenchTimeline();
    renderWorkbenchInspector();
    renderEngineBox();
    updateTransportUI();
  }

  // =========================================================================
  // Secondary Pages: Realtime (Live WS), Voices (Real Vault), Models, History, Settings
  // =========================================================================
  async function refreshMicDevices() {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      state.realtime.devices = devs.filter((d) => d.kind === 'audioinput');
    } catch {}
  }

  function renderRealtime(root) {
    wbMounted = false;
    const rt = state.realtime;
    const caps = rt.caps;
    const rtModels = state.models.filter((m) => m.engine === 'seedvc' && m.realtime_capable);
    const modelCards = rtModels.length
      ? rtModels
      : [
          { id: 'seedvc-realtime', name: 'Seed-VC XLSR Tiny Real-time', realtime_mode: 'realtime', size_bytes: 142114222 },
          { id: 'seedvc-small-wavenet', name: 'Seed-VC Whisper Small', realtime_mode: 'experimental_fallback', size_bytes: 440314371 },
        ];
    const selectedRef =
      state.referenceVault.find((v) => v.artifactId === rt.referenceArtifactId) ||
      (state.artifacts.reference ? { artifactId: state.artifacts.reference.id, filename: state.seedvc.refName || '参考音频', durationSec: state.seedvc.refDurationSec || 0, sampleRate: state.seedvc.refSampleRate || '--' } : null);

    const micOptions = rt.devices.length
      ? rt.devices.map((d, idx) => `<option value="${d.deviceId}" ${rt.selectedDeviceId === d.deviceId ? 'selected' : ''}>${d.label || `系统麦克风 #${idx + 1}`}</option>`).join('')
      : `<option value="">默认系统麦克风（点击检测电平读取列表）</option>`;

    const sessionBusy = rt.status === 'running' || rt.status === 'connecting';
    const supportedSrs = caps?.supported_sample_rates || [16000, 22050, 44100, 48000];

    root.innerHTML = `
      <div class="rt-shell">
        <!-- 40px Studio Sub-Toolbar (matches Song Workbench & Text Dubbing) -->
        <div class="rt-topbar">
          <div class="tts-topbar-left">
            <span class="tts-title">实时变声</span>
            <span class="slash-sep">/</span>
            <span class="tts-model-status mono">
              <span class="status-dot ${rt.status === 'running' ? 'green' : caps?.dedicated_model_available ? 'green' : ''}"></span>
              <span id="rtStatusBadge">${rt.status === 'running' || rt.status === 'connecting' ? rt.statusText : caps?.dedicated_model_available ? `专用实时模型就绪 · ${rt.voiceModelId}` : '检测实时引擎中'}</span>
            </span>
          </div>

          <div style="display:flex;align-items:center;gap:12px">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-2);cursor:pointer">
              <input id="rtMonChk" type="checkbox" ${rt.monitorOutput ? 'checked' : ''} /> 播放输出监听
            </label>
            <button id="btnRtPower" class="btn ${sessionBusy ? 'btn-danger' : 'btn-primary'}" type="button" style="height:28px;padding:0 14px" ${!state.backendLive ? 'disabled' : ''}>
              ${rt.status === 'connecting' ? '<span class="spin-ring"></span> 加载并预热中...' : rt.status === 'running' ? '停止实时变声' : `${ICONS.play} 启动实时变声`}
            </button>
          </div>
        </div>

        <div class="rt-body">
          <!-- Left Main Live Audio Console -->
          <section class="rt-main">
            ${rt.errorMsg ? `<div class="surface" style="padding:10px 14px;border-color:rgba(224,108,117,0.45);color:#f0959c;font-size:12.5px">${rt.errorMsg}</div>` : ''}
            <div id="rtOverloadWarn" class="surface" style="display:none;padding:10px 14px;border-color:rgba(224,108,117,0.45);color:#f0959c;font-size:12.5px"></div>

            <!-- 1. Wide Input Noise Gate & Live Meter -->
            <div id="rtGateBox" class="rt-gate-card ${rt.gateEnabled ? '' : 'is-disabled'}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
                <div style="display:flex;align-items:center;gap:9px">
                  <span style="font-size:12.5px;font-weight:600;color:var(--text-1)">输入阈值过滤（噪声门）</span>
                  <span id="rtGateState" class="mono" style="font-size:11px;color:var(--text-3)">点右侧「检测电平」可先校准门限</span>
                </div>
                <div style="display:flex;align-items:center;gap:10px">
                  ${
                    !sessionBusy
                      ? `<button id="btnRtProbeMic" class="tts-quick-chip ${rt.probingMic ? 'active' : ''}" type="button" title="无需加载模型，直接本地试麦观察底噪以校准门限">${rt.probingMic ? '停止检测' : '检测电平'}</button>`
                      : ''
                  }
                  <label style="display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--text-2);cursor:pointer">
                    <input id="rtGateChk" type="checkbox" ${rt.gateEnabled ? 'checked' : ''} /> 启用过滤
                  </label>
                </div>
              </div>

              <div>
                <div class="rt-gate-meter-lg" title="绿色表示超过门限（触发变声），灰色表示低于门限（静音过滤）">
                  <div id="rtGateFill" class="gate-meter-fill"></div>
                  <div id="rtGateLine" class="gate-threshold-line" style="left:${(((rt.gateThresholdDb + 60) / 60) * 100).toFixed(1)}%"></div>
                </div>
                <div class="rt-db-ticks mono">
                  <span>-60</span><span>-48</span><span>-36</span><span>-24</span><span>-12</span><span>0 dB</span>
                </div>
              </div>

              <div style="display:flex;flex-direction:column;gap:5px">
                <div class="mono" style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-3)">
                  <span>当前输入 <strong id="rtInputDbVal" style="color:var(--text-1)">-- dB</strong></span>
                  <span>触发门限 <strong id="rtGateThVal" style="color:var(--tungsten)">${rt.gateThresholdDb} dB</strong>（带 260ms 防截尾保持）</span>
                </div>
                <input id="rtGateRng" type="range" min="-60" max="-10" step="1" value="${rt.gateThresholdDb}" ${rt.gateEnabled ? '' : 'disabled'} style="width:100%" />
              </div>
            </div>

            <!-- 2. Realtime Model Engine Cards (Zero Native Dropdown) -->
            <div style="display:flex;flex-direction:column;gap:8px">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <span style="font-size:11.5px;font-weight:500;color:var(--text-3)">实时推理引擎</span>
                <span class="mono" style="font-size:10.5px;color:var(--text-3)">${sessionBusy ? '停止会话后可切换模型' : '已本地离线预装 · 启动自动预热'}</span>
              </div>
              <div class="rt-model-grid">
                ${modelCards
                  .map((m) => {
                    const active = rt.voiceModelId === m.id;
                    const isDed = m.realtime_mode === 'realtime';
                    const mb = m.size_bytes ? `${(m.size_bytes / 1024 / 1024).toFixed(0)} MB` : '';
                    return `
                      <button type="button" class="rt-model-card ${active ? 'active' : ''}" data-rt-model="${m.id}" ${sessionBusy ? 'disabled' : ''}>
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0">
                          <span style="font-size:12.5px;font-weight:600;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${m.name}</span>
                          <span class="chip mono" style="height:18px;font-size:10px;white-space:nowrap;flex-shrink:0;color:${isDed ? 'var(--green)' : 'var(--text-2)'}">${isDed ? '专用低延迟' : '实验回退'}</span>
                        </div>
                        <div style="font-size:11.5px;color:var(--text-3);line-height:1.4">
                          ${isDed ? `预热后稳态约 82 ms · ${mb} · 推荐日常对话与直播` : `稳态约 93 ms · ${mb} · Whisper Small 回退备选`}
                        </div>
                      </button>`;
                  })
                  .join('')}
              </div>
            </div>

            <!-- 3. Precision Rotary Tuning Console -->
            <div class="surface-well knob-grid">
              ${knobHtml({ id: 'rtBlock', label: '分块时长', value: rt.blockMs, min: 80, max: 400, step: 20, defVal: 180, color: '#d99b43', format: (v) => `${v} ms` })}
              ${knobHtml({ id: 'rtFade', label: '交叉淡化', value: rt.crossfadeMs, min: 20, max: 120, step: 10, defVal: 40, color: '#61aed6', format: (v) => `${v} ms` })}
              ${knobHtml({ id: 'rtSteps', label: '扩散步数', value: rt.diffusionSteps, min: 2, max: 30, step: 2, defVal: 8, color: '#9589c4', format: (v) => `${v} 步` })}
              ${knobHtml({ id: 'rtRefLen', label: '参考上限', value: rt.maxPromptSec, min: 1, max: 12, step: 1, defVal: 3, color: '#72b8a8', format: (v) => `${v} 秒` })}
            </div>

            <!-- 4. Live Latency Telemetry & Area-Fill Sparkline -->
            <div class="rt-telemetry-card">
              <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px">
                <div class="kv-box">
                  <div class="kv-k">单块推理耗时</div>
                  <div id="rtInferVal" class="kv-v mono" style="font-size:16px">--</div>
                </div>
                <div class="kv-box">
                  <div class="kv-k">估算端到端延迟</div>
                  <div id="rtTotalVal" class="kv-v mono" style="font-size:16px">--</div>
                </div>
                <div class="kv-box">
                  <div class="kv-k">已处理语音帧</div>
                  <div id="rtFrameVal" class="kv-v mono" style="font-size:16px">--</div>
                </div>
              </div>

              <div class="rt-spark-wrap">
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:10.5px;color:var(--text-3)">
                  <span>实时单块推理耗时趋势</span>
                  <span class="mono">目标：保持低于分块时长 ${rt.blockMs} ms</span>
                </div>
                <canvas id="rtSparkline" style="width:100%;flex:1;min-height:76px;display:block"></canvas>
              </div>
            </div>
          </section>

          <!-- Right 330px Hardware & Reference Voice Rail -->
          <aside class="rt-rail">
            <!-- 1. Target Reference Voice Picker -->
            <div class="tts-rail-sec">
              <div class="tts-sec-head">
                <span>目标参考音色</span>
                <button id="btnRtUpRef" class="tts-quick-chip" type="button" ${sessionBusy ? 'disabled' : ''}>上传新样本</button>
                <input id="rtRefFile" type="file" accept=".wav,.mp3,.flac,.m4a,.ogg,.opus,audio/*" style="display:none" />
              </div>

              ${
                selectedRef
                  ? `<div class="tts-voice-card ready">
                       <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                         <div style="min-width:0;flex:1">
                           <div style="font-size:12px;font-weight:500;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${selectedRef.filename}">${selectedRef.displayName || selectedRef.filename}</div>
                           <div class="mono" style="font-size:10.5px;color:var(--text-3);margin-top:2px">${selectedRef.durationSec} 秒 · ${selectedRef.sampleRate || '参考干声'}</div>
                         </div>
                         <button id="btnRtPlayRef" class="t-btn" type="button" style="width:24px;height:24px;border:1px solid var(--line-2);border-radius:4px;flex-shrink:0" title="试听参考干声">
                           ${state.vaultPlayingId === selectedRef.artifactId ? ICONS.pause : ICONS.play}
                         </button>
                       </div>
                     </div>`
                  : `<div class="tts-voice-card" style="border-style:dashed;padding:12px;text-align:center;color:var(--text-3);font-size:11.5px">
                       尚未选择参考音色，请上传或从下方点选
                     </div>`
              }

              ${
                state.referenceVault.length
                  ? `<div style="display:flex;flex-direction:column;gap:4px">
                       <div style="font-size:10.5px;color:var(--text-3)">历史音色库（点击即选）</div>
                       <div class="tts-vault-list" style="max-height:176px">
                         ${state.referenceVault
                           .slice(0, 10)
                           .map((v) => {
                             const isCur = rt.referenceArtifactId === v.artifactId;
                             return `
                               <button type="button" class="tts-vault-row ${isCur ? 'active' : ''}" data-rt-ref="${v.artifactId}" ${sessionBusy ? 'disabled' : ''} title="${v.filename}">
                                 <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1">${v.pinned ? '★ ' : ''}${v.displayName}</span>
                                 <span class="mono" style="font-size:10.5px;color:var(--text-3);flex-shrink:0">${v.durationSec}s</span>
                               </button>`;
                           })
                           .join('')}
                       </div>
                     </div>`
                  : ''
              }
            </div>

            <!-- 2. Audio Input & Sample Rate -->
            <div class="tts-rail-sec">
              <div class="tts-sec-head">
                <span>音频输入与采样率</span>
                <span class="mono" style="font-size:10.5px">WS PCM32</span>
              </div>

              <div>
                <div style="font-size:11px;color:var(--text-3);margin-bottom:5px">麦克风输入设备</div>
                <select id="rtMicSel" class="field-select" ${sessionBusy ? 'disabled' : ''}>${micOptions}</select>
              </div>

              <div>
                <div style="font-size:11px;color:var(--text-3);margin-bottom:5px">推流采样率</div>
                <div class="seg" style="width:100%">
                  ${supportedSrs
                    .map((sr) => `<button type="button" class="seg-item mono ${rt.sampleRate === sr ? 'active' : ''}" data-rt-sr="${sr}" ${sessionBusy ? 'disabled' : ''} style="flex:1;justify-content:center;padding:0 4px;font-size:11px">${(sr / 1000).toFixed(sr === 22050 ? 1 : 0)}k</button>`)
                    .join('')}
                </div>
              </div>
            </div>

            <!-- 3. Virtual Mic Routing Note -->
            <div class="tts-rail-sec grow" style="justify-content:flex-end">
              <div class="surface-well" style="padding:11px 12px;font-size:11.5px;color:var(--text-2);line-height:1.65">
                <div style="color:var(--text-1);font-weight:500;margin-bottom:4px">监听与虚拟声卡提示</div>
                1. 建议佩戴耳机，防止扬声器声音串入麦克风引起回声。<br />
                2. 需接入 OBS / 语音软件时，将系统输出路由到 VB-Cable 或 VoiceMeeter 即可。
              </div>
            </div>
          </aside>
        </div>
      </div>
    `;

    document.getElementById('btnRtPower').onclick = startRealtimeSession;
    root.querySelectorAll('[data-rt-model]').forEach((b) => (b.onclick = () => {
      if (sessionBusy) return;
      rt.voiceModelId = b.dataset.rtModel;
      renderStage();
    }));
    root.querySelectorAll('[data-rt-ref]').forEach((b) => (b.onclick = () => {
      if (sessionBusy) return;
      rt.referenceArtifactId = b.dataset.rtRef;
      renderStage();
    }));
    root.querySelectorAll('[data-rt-sr]').forEach((b) => (b.onclick = () => {
      if (sessionBusy) return;
      rt.sampleRate = Number(b.dataset.rtSr);
      root.querySelectorAll('[data-rt-sr]').forEach((x) => x.classList.toggle('active', Number(x.dataset.rtSr) === rt.sampleRate));
    }));
    const playRefBtn = document.getElementById('btnRtPlayRef');
    if (playRefBtn && selectedRef) {
      playRefBtn.onclick = () => toggleVaultPreview(selectedRef);
    }

    document.getElementById('rtMicSel').onchange = (e) => {
      rt.selectedDeviceId = e.target.value;
      if (rt.probingMic) startMicLevelProbe(true);
    };
    const probeBtn = document.getElementById('btnRtProbeMic');
    if (probeBtn) {
      probeBtn.onclick = () => {
        if (rt.probingMic) stopMicLevelProbe(false);
        else startMicLevelProbe(false);
      };
    }
    document.getElementById('rtMonChk').onchange = (e) => { rt.monitorOutput = e.target.checked; };
    document.getElementById('rtGateChk').onchange = (e) => {
      rt.gateEnabled = e.target.checked;
      const box = document.getElementById('rtGateBox');
      const rng = document.getElementById('rtGateRng');
      if (box) box.classList.toggle('is-disabled', !rt.gateEnabled);
      if (rng) rng.disabled = !rt.gateEnabled;
      updateRealtimeGateMeterDOM();
    };
    document.getElementById('rtGateRng').oninput = (e) => {
      rt.gateThresholdDb = Number(e.target.value);
      updateRealtimeGateMeterDOM();
    };
    const upBtn = document.getElementById('btnRtUpRef');
    const upInp = document.getElementById('rtRefFile');
    upBtn.onclick = () => upInp.click();
    upInp.onchange = async (e) => {
      await handleReferenceUpload(e.target.files[0]);
      await loadReferenceVault();
      renderStage();
    };

    bindKnobs({
      rtBlock: { get: () => rt.blockMs, set: (v) => { rt.blockMs = v; drawRealtimeSparkline(); }, format: (v) => `${v} ms` },
      rtFade: { get: () => rt.crossfadeMs, set: (v) => { rt.crossfadeMs = v; }, format: (v) => `${v} ms` },
      rtSteps: { get: () => rt.diffusionSteps, set: (v) => { rt.diffusionSteps = v; }, format: (v) => `${v} 步` },
      rtRefLen: { get: () => rt.maxPromptSec, set: (v) => { rt.maxPromptSec = v; }, format: (v) => `${v} 秒` },
    });
    updateRealtimeTelemetryDOM();
    updateRealtimeGateMeterDOM();
  }

  // =========================================================================
  // Text Dubbing (CosyVoice3 Fun 0.5B Local TTS)
  // =========================================================================
  async function ensureTtsProject() {
    if (state.tts.projectId) return state.tts.projectId;
    const label = (state.tts.text || '').trim().slice(0, 14) || '语音合成';
    const proj = await apiFetch('/api/v1/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `文本配音 · ${label}`, mode: 'text_dubbing' }),
    });
    state.tts.projectId = proj.id;
    state.tts.projectName = proj.name;
    logLine(`[文本配音] 已创建配音项目 ${proj.id.slice(0, 8)}`);
    return proj.id;
  }

  function stopTtsRefPlayback() {
    if (ttsRefSourceNode) { try { ttsRefSourceNode.stop(); } catch {} ttsRefSourceNode = null; }
    state.tts.playingRef = false;
  }

  function stopTtsTakePlayback() {
    if (ttsTakeSourceNode) { try { ttsTakeSourceNode.stop(); } catch {} ttsTakeSourceNode = null; }
    clearInterval(ttsTakeTimer);
    ttsTakeTimer = null;
    state.tts.playingTake = false;
  }

  function toggleTtsRefPlayback() {
    if (state.tts.playingRef) {
      stopTtsRefPlayback();
      if (state.page === 'tts') renderStage();
      return;
    }
    if (!ttsRefAudio.buffer) { toast('参考音频尚未加载'); return; }
    stopPlayback();
    stopTtsTakePlayback();
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const src = audioCtx.createBufferSource();
    src.buffer = ttsRefAudio.buffer;
    src.connect(audioCtx.destination);
    src.start(0);
    ttsRefSourceNode = src;
    state.tts.playingRef = true;
    src.onended = () => {
      if (ttsRefSourceNode === src) {
        ttsRefSourceNode = null;
        state.tts.playingRef = false;
        if (state.page === 'tts') renderStage();
      }
    };
    if (state.page === 'tts') renderStage();
  }

  function sliceAudioBufferToWavFile(buffer, startSec, endSec, originalName) {
    const sr = buffer.sampleRate;
    const chCount = Math.min(2, buffer.numberOfChannels);
    const sFrame = Math.max(0, Math.min(buffer.length - 1, Math.floor(startSec * sr)));
    const maxEndFrame = Math.min(buffer.length, sFrame + Math.floor(29.8 * sr));
    const eFrame = Math.max(sFrame + Math.min(sr, buffer.length - sFrame), Math.min(maxEndFrame, Math.floor(endSec * sr)));
    const length = Math.max(1, eFrame - sFrame);

    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const sliced = audioCtx.createBuffer(chCount, length, sr);
    for (let c = 0; c < chCount; c++) {
      const src = buffer.getChannelData(c);
      sliced.getChannelData(c).set(src.subarray(sFrame, sFrame + length));
    }
    const base = (originalName || 'reference').replace(/\.[^.]+$/, '');
    const mm = String(Math.floor(startSec / 60)).padStart(2, '0');
    const ss = String(Math.floor(startSec % 60)).padStart(2, '0');
    return encodeAudioBufferToWavFile(sliced, `${base}_${mm}m${ss}s.wav`);
  }

  // Interactive Audio Cropper Modal (Auto-opened for > 30s CosyVoice reference audio)
  let cropSession = null;

  function stopCropPlayback() {
    if (cropSession?.srcNode) {
      try { cropSession.srcNode.stop(); } catch {}
      cropSession.srcNode = null;
    }
    if (cropSession?.timer) {
      clearInterval(cropSession.timer);
      cropSession.timer = null;
    }
    if (cropSession) {
      cropSession.playing = false;
      cropSession.playSec = cropSession.startSec;
    }
  }

  function closeAudioCropper() {
    stopCropPlayback();
    cropSession = null;
    const root = document.getElementById('cropModalRoot');
    if (root) root.innerHTML = '';
  }

  function drawCropperCanvas() {
    if (!cropSession) return;
    const cv = document.getElementById('cropWaveCanvas');
    if (!cv) return;
    const { buffer, peaks, startSec, endSec, playing, playSec } = cropSession;
    const dur = buffer.duration || 1;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 700;
    const h = cv.clientHeight || 122;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const mid = h / 2;
    const x1 = (startSec / dur) * w;
    const x2 = (endSec / dur) * w;

    // Subtle gridlines
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 1;
    for (let g = 1; g < 10; g++) {
      const gx = Math.round((w / 10) * g) + 0.5;
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.stroke();

    // Waveform bars (bright inside selection, dimmed outside)
    const count = peaks.length;
    const step = w / count;
    const barW = Math.max(1.2, step * 0.58);
    for (let i = 0; i < count; i++) {
      const bx = i * step;
      const inSel = bx + barW >= x1 && bx <= x2;
      const bh = Math.max(2, peaks[i] * (h - 20));
      ctx.fillStyle = inSel ? '#d99b43' : 'rgba(146,146,158,0.28)';
      ctx.fillRect(bx, mid - bh / 2, barW, bh);
    }

    // Dimmed outer masks
    ctx.fillStyle = 'rgba(8,8,10,0.52)';
    if (x1 > 0) ctx.fillRect(0, 0, x1, h);
    if (x2 < w) ctx.fillRect(x2, 0, w - x2, h);

    // Selected region tint & top/bottom rails
    ctx.fillStyle = 'rgba(217,155,67,0.11)';
    ctx.fillRect(x1, 0, Math.max(2, x2 - x1), h);
    ctx.fillStyle = '#d99b43';
    ctx.fillRect(x1, 0, Math.max(2, x2 - x1), 2);
    ctx.fillRect(x1, h - 2, Math.max(2, x2 - x1), 2);

    // Left & Right tactile handles
    const drawHandle = (hx) => {
      ctx.fillStyle = '#ededf0';
      ctx.fillRect(hx - 2, 0, 4, h);
      ctx.fillStyle = '#d99b43';
      ctx.fillRect(hx - 5, mid - 16, 10, 32);
      ctx.fillStyle = '#0a0a0c';
      ctx.fillRect(hx - 1.5, mid - 7, 1, 14);
      ctx.fillRect(hx + 0.5, mid - 7, 1, 14);
    };
    drawHandle(Math.max(5, Math.min(w - 5, x1)));
    drawHandle(Math.max(5, Math.min(w - 5, x2)));

    // Live playhead inside selection
    if (playing) {
      const px = Math.round((playSec / dur) * w) + 0.5;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
    }
  }

  function syncCropperReadouts() {
    if (!cropSession) return;
    const { startSec, endSec, maxSec, playing } = cropSession;
    const len = Math.max(0.1, endSec - startSec);
    const sEl = document.getElementById('cropStartVal');
    const eEl = document.getElementById('cropEndVal');
    const lEl = document.getElementById('cropLenVal');
    const rS = document.getElementById('cropStartRng');
    const rE = document.getElementById('cropEndRng');
    const btnOk = document.getElementById('btnCropConfirm');
    const btnPlay = document.getElementById('btnCropPlay');

    if (sEl) sEl.textContent = fmtTime(startSec, true);
    if (eEl) eEl.textContent = fmtTime(endSec, true);
    if (lEl) lEl.textContent = `${len.toFixed(1)} 秒 / ${maxSec} 秒上限`;
    if (rS) rS.value = String(startSec.toFixed(1));
    if (rE) rE.value = String(endSec.toFixed(1));
    if (btnOk) btnOk.textContent = `确认裁剪并使用（${len.toFixed(1)} 秒）`;
    if (btnPlay) {
      btnPlay.classList.toggle('btn-accent', playing);
      btnPlay.innerHTML = playing ? `${ICONS.pause} 停止试听` : `${ICONS.play} 试听选区`;
    }
    document.querySelectorAll('[data-crop-preset]').forEach((b) => {
      b.classList.toggle('active', Math.abs(Number(b.dataset.cropPreset) - len) < 0.25);
    });
    drawCropperCanvas();
  }

  function toggleCropPlayback() {
    if (!cropSession) return;
    if (cropSession.playing) {
      stopCropPlayback();
      syncCropperReadouts();
      return;
    }
    stopPlayback();
    stopTtsRefPlayback();
    stopTtsTakePlayback();

    const { buffer, startSec, endSec } = cropSession;
    const segDur = Math.max(0.2, endSec - startSec);
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    const gain = audioCtx.createGain();
    gain.gain.value = state.masterVolume;
    src.connect(gain);
    gain.connect(audioCtx.destination);
    src.start(0, startSec, segDur);

    cropSession.srcNode = src;
    cropSession.playing = true;
    cropSession.playSec = startSec;
    const t0 = audioCtx.currentTime;

    src.onended = () => {
      if (cropSession && cropSession.srcNode === src) {
        stopCropPlayback();
        syncCropperReadouts();
      }
    };
    cropSession.timer = setInterval(() => {
      if (!cropSession) return;
      cropSession.playSec = Math.min(endSec, startSec + (audioCtx.currentTime - t0));
      drawCropperCanvas();
    }, 40);
    syncCropperReadouts();
  }

  function openAudioCropper({ buffer, filename, maxSec = 29.5, onConfirm }) {
    closeAudioCropper();
    const dur = buffer.duration;
    const ch = buffer.getChannelData(0);
    const peakCount = 320;
    const step = Math.max(1, Math.floor(ch.length / peakCount));
    const peaks = [];
    let maxP = 0.005;
    for (let i = 0; i < peakCount; i++) {
      let p = 0;
      const base = i * step;
      const stride = Math.max(1, Math.floor(step / 12));
      for (let j = 0; j < step; j += stride) {
        const v = Math.abs(ch[base + j] || 0);
        if (v > p) p = v;
      }
      peaks.push(p);
      if (p > maxP) maxP = p;
    }

    // Smart initial selection: start near first energetic vocal section or 15%, default 12s
    const normPeaks = peaks.map((p) => Math.max(0.04, p / maxP));
    let smartStart = 0;
    for (let i = 0; i < normPeaks.length; i++) {
      if (normPeaks[i] > 0.28) {
        smartStart = Math.max(0, (i / normPeaks.length) * dur - 0.5);
        break;
      }
    }
    const defaultLen = Math.min(12, maxSec, dur);
    if (smartStart + defaultLen > dur) smartStart = Math.max(0, dur - defaultLen);
    const initEnd = Math.min(dur, smartStart + defaultLen);

    cropSession = {
      buffer,
      peaks: normPeaks,
      filename,
      maxSec,
      startSec: Number(smartStart.toFixed(1)),
      endSec: Number(initEnd.toFixed(1)),
      playing: false,
      playSec: smartStart,
      srcNode: null,
      timer: null,
      dragMode: null,
      dragOffsetSec: 0,
      onConfirm,
    };

    const ticks = Array.from({ length: 6 }, (_, i) => fmtTime((dur * i) / 5));
    const root = document.getElementById('cropModalRoot');
    root.innerHTML = `
      <div class="crop-backdrop" id="cropBackdrop">
        <div class="crop-dialog" role="dialog" aria-modal="true" aria-label="裁剪参考音频">
          <div class="crop-header">
            <div style="min-width:0">
              <div style="display:flex;align-items:center;gap:8px">
                <span style="font-size:14px;font-weight:600;color:var(--text-1)">裁剪参考音频</span>
                <span class="chip mono">${dur.toFixed(1)} 秒 → 需 ≤ 30 秒</span>
              </div>
              <div style="font-size:11.5px;color:var(--text-3);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                ${filename} · 拖动左右手柄或整体移动高亮选区（推荐 5–15 秒纯净人声干声）
              </div>
            </div>
            <button id="btnCropClose" class="btn btn-ghost" type="button" style="height:26px;padding:0 8px">✕</button>
          </div>

          <div class="crop-body">
            <div>
              <div id="cropStage" class="crop-wave-stage">
                <canvas id="cropWaveCanvas" class="crop-wave-canvas"></canvas>
              </div>
              <div class="crop-ruler mono">${ticks.map((t) => `<span>${t}</span>`).join('')}</div>
            </div>

            <div class="crop-controls-bar">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <button id="btnCropPlay" class="btn" type="button">${ICONS.play} 试听选区</button>
                <span id="cropLenVal" class="chip mono" style="color:var(--tungsten)"></span>
              </div>
              <div class="seg" title="快捷设置选区时长">
                ${[5, 10, 15, 25, 29]
                  .filter((s) => s <= Math.ceil(dur))
                  .map((s) => `<button type="button" class="seg-item mono" data-crop-preset="${Math.min(s, maxSec)}" style="height:24px;padding:0 8px;font-size:11px">${s === 29 ? '30秒' : s + '秒'}</button>`)
                  .join('')}
              </div>
            </div>

            <div class="crop-fine-grid">
              <div class="tts-param-row">
                <div class="fusion-slider-head">
                  <span>选区起点</span>
                  <span id="cropStartVal" class="mono" style="color:var(--text-1)"></span>
                </div>
                <input id="cropStartRng" type="range" min="0" max="${Math.max(0, dur - 1).toFixed(1)}" step="0.1" value="${cropSession.startSec}" style="width:100%" />
              </div>
              <div class="tts-param-row">
                <div class="fusion-slider-head">
                  <span>选区终点</span>
                  <span id="cropEndVal" class="mono" style="color:var(--text-1)"></span>
                </div>
                <input id="cropEndRng" type="range" min="1" max="${dur.toFixed(1)}" step="0.1" value="${cropSession.endSec}" style="width:100%" />
              </div>
            </div>
          </div>

          <div class="crop-footer">
            <span style="font-size:11.5px;color:var(--text-3)">浏览器本地无损裁剪为 WAV 后自动上传</span>
            <div style="display:flex;gap:8px">
              <button id="btnCropCancel" class="btn" type="button">取消</button>
              <button id="btnCropConfirm" class="btn btn-primary" type="button">确认裁剪并使用</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const clampRange = (nextStart, nextEnd, anchor = 'none') => {
      let s = Math.max(0, Math.min(dur - 1, nextStart));
      let e = Math.max(1, Math.min(dur, nextEnd));
      if (e - s < 1) {
        if (anchor === 'start') e = Math.min(dur, s + 1);
        else s = Math.max(0, e - 1);
      }
      if (e - s > maxSec) {
        if (anchor === 'start') e = Math.min(dur, s + maxSec);
        else s = Math.max(0, e - maxSec);
      }
      cropSession.startSec = Number(s.toFixed(1));
      cropSession.endSec = Number(e.toFixed(1));
      if (cropSession.playing) stopCropPlayback();
      syncCropperReadouts();
    };

    const stage = document.getElementById('cropStage');
    stage.onpointerdown = (ev) => {
      const rect = stage.getBoundingClientRect();
      const lx = ev.clientX - rect.left;
      const x1 = (cropSession.startSec / dur) * rect.width;
      const x2 = (cropSession.endSec / dur) * rect.width;
      const sec = Math.max(0, Math.min(dur, (lx / rect.width) * dur));

      if (Math.abs(lx - x1) <= 10) {
        cropSession.dragMode = 'left';
      } else if (Math.abs(lx - x2) <= 10) {
        cropSession.dragMode = 'right';
      } else if (lx > x1 && lx < x2) {
        cropSession.dragMode = 'move';
        cropSession.dragOffsetSec = sec - cropSession.startSec;
      } else {
        // Click outside: center current selection window on click point
        const len = cropSession.endSec - cropSession.startSec;
        const ns = Math.max(0, Math.min(dur - len, sec - len / 2));
        clampRange(ns, ns + len, 'start');
        cropSession.dragMode = 'move';
        cropSession.dragOffsetSec = sec - cropSession.startSec;
      }
      stage.setPointerCapture(ev.pointerId);
    };

    stage.onpointermove = (ev) => {
      const rect = stage.getBoundingClientRect();
      const lx = ev.clientX - rect.left;
      const x1 = (cropSession.startSec / dur) * rect.width;
      const x2 = (cropSession.endSec / dur) * rect.width;
      const sec = Math.max(0, Math.min(dur, (lx / rect.width) * dur));

      if (!cropSession.dragMode) {
        if (Math.abs(lx - x1) <= 10 || Math.abs(lx - x2) <= 10) stage.style.cursor = 'ew-resize';
        else if (lx > x1 && lx < x2) stage.style.cursor = 'grab';
        else stage.style.cursor = 'crosshair';
        return;
      }
      if (cropSession.dragMode === 'left') {
        clampRange(Math.min(sec, cropSession.endSec - 1), cropSession.endSec, 'start');
      } else if (cropSession.dragMode === 'right') {
        clampRange(cropSession.startSec, Math.max(sec, cropSession.startSec + 1), 'end');
      } else if (cropSession.dragMode === 'move') {
        const len = cropSession.endSec - cropSession.startSec;
        const ns = Math.max(0, Math.min(dur - len, sec - cropSession.dragOffsetSec));
        clampRange(ns, ns + len, 'start');
      }
    };

    stage.onpointerup = (ev) => {
      if (cropSession?.dragMode) {
        cropSession.dragMode = null;
        try { stage.releasePointerCapture(ev.pointerId); } catch {}
      }
    };

    document.getElementById('cropStartRng').oninput = (ev) => clampRange(Number(ev.target.value), cropSession.endSec, 'start');
    document.getElementById('cropEndRng').oninput = (ev) => clampRange(cropSession.startSec, Number(ev.target.value), 'end');
    document.querySelectorAll('[data-crop-preset]').forEach((b) => (b.onclick = () => {
      const len = Math.min(maxSec, dur, Number(b.dataset.cropPreset));
      let s = cropSession.startSec;
      if (s + len > dur) s = Math.max(0, dur - len);
      clampRange(s, s + len, 'start');
    }));

    document.getElementById('btnCropPlay').onclick = toggleCropPlayback;
    document.getElementById('btnCropClose').onclick = closeAudioCropper;
    document.getElementById('btnCropCancel').onclick = closeAudioCropper;
    document.getElementById('cropBackdrop').onclick = (ev) => { if (ev.target.id === 'cropBackdrop') closeAudioCropper(); };
    document.getElementById('btnCropConfirm').onclick = async () => {
      const btn = document.getElementById('btnCropConfirm');
      if (btn) { btn.disabled = true; btn.textContent = '正在编码并上传...'; }
      stopCropPlayback();
      const { buffer: srcBuf, startSec, endSec, filename: origName, onConfirm: cb } = cropSession;
      try {
        const wavFile = sliceAudioBufferToWavFile(srcBuf, startSec, endSec, origName);
        closeAudioCropper();
        await cb(wavFile);
      } catch (err) {
        toast(`裁剪编码失败：${err.message}`);
        if (btn) { btn.disabled = false; btn.textContent = '确认裁剪并使用'; }
      }
    };

    syncCropperReadouts();
  }

  async function handleTtsReferenceUpload(file) {
    if (!file) return;
    stopTtsRefPlayback();
    state.tts.errorMsg = '';
    try {
      const decoded = await decodeAudioToPeaks(await file.arrayBuffer(), 96);
      const dur = Number(decoded.buffer.duration.toFixed(1));
      if (dur > 30) {
        toast(`音频时长 ${dur} 秒（超过 30 秒），已打开裁剪窗口`);
        openAudioCropper({
          buffer: decoded.buffer,
          filename: file.name,
          maxSec: 29.5,
          onConfirm: async (croppedWav) => {
            await handleTtsReferenceUpload(croppedWav);
          },
        });
        return;
      }
      ttsRefAudio = decoded;
      state.tts.refName = file.name;
      state.tts.refDurationSec = dur;
      state.tts.refSampleRate = `${(decoded.buffer.sampleRate / 1000).toFixed(1)} kHz`;
      state.tts.refSizeKb = Math.max(1, Math.round(file.size / 1024));
    } catch {
      state.tts.refName = file.name;
      state.tts.refSizeKb = Math.max(1, Math.round(file.size / 1024));
    }

    if (state.backendLive) {
      try {
        const pid = await ensureTtsProject();
        const form = new FormData();
        form.append('file', file);
        const art = await apiFetch(`/api/v1/projects/${pid}/reference`, { method: 'POST', body: form });
        state.tts.promptArtifact = art;
        if (art.duration_ms) state.tts.refDurationSec = Number((art.duration_ms / 1000).toFixed(1));
        if (art.sample_rate) state.tts.refSampleRate = `${(art.sample_rate / 1000).toFixed(1)} kHz`;
        logLine(`[文本配音] 参考音色已上传 reference=${art.id.slice(0, 8)}`);
        toast(`配音参考音色已就绪（${state.tts.refDurationSec} 秒）`);
        refreshProjectList().then(loadReferenceVault);
      } catch (err) {
        state.tts.errorMsg = err.message;
        toast(`参考音频上传失败：${err.message}`);
      }
    }
    if (state.page === 'tts') renderStage();
  }

  async function reuseVaultReferenceInTts(item) {
    if (!item) return;
    try {
      if (item.promptText) state.tts.promptText = item.promptText;
      toast(`正在载入配音参考音色：${item.displayName || item.filename}`);
      const res = await fetch(artifactDownloadUrl(item.artifactId), { headers: apiHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const file = new File([blob], item.filename, { type: blob.type || 'audio/wav' });
      await handleTtsReferenceUpload(file);
    } catch (err) {
      toast(`载入参考音色失败：${err.message}`);
    }
  }

  async function toggleTtsRefRecording() {
    if (state.tts.recording) {
      clearInterval(ttsRecTimer);
      state.tts.recording = false;
      if (ttsRecMedia && ttsRecMedia.state !== 'inactive') ttsRecMedia.stop();
      else if (state.page === 'tts') renderStage();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      ttsRecChunks = [];
      ttsRecMedia = new MediaRecorder(stream);
      ttsRecMedia.ondataavailable = (e) => { if (e.data.size > 0) ttsRecChunks.push(e.data); };
      ttsRecMedia.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        try {
          const blob = new Blob(ttsRecChunks, { type: ttsRecMedia.mimeType || 'audio/webm' });
          audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
          const decoded = await audioCtx.decodeAudioData(await blob.arrayBuffer());
          const wavFile = encodeAudioBufferToWavFile(decoded, `配音参考_${new Date().toTimeString().slice(0, 5).replace(':', '')}.wav`);
          await handleTtsReferenceUpload(wavFile);
        } catch (err) {
          toast(`录音转 WAV 失败：${err.message}`);
        }
      };
      ttsRecMedia.start();
      state.tts.recording = true;
      state.tts.recSec = 0;
      if (state.page === 'tts') renderStage();
      ttsRecTimer = setInterval(() => {
        state.tts.recSec += 0.2;
        const el = document.getElementById('ttsRecTimer');
        if (el) el.textContent = `${state.tts.recSec.toFixed(1)}s`;
        if (state.tts.recSec >= 25) toggleTtsRefRecording();
      }, 200);
    } catch (err) {
      toast(`无法打开麦克风：${err.message}`);
    }
  }

  function drawTtsRefMiniWave() {
    const cv = document.getElementById('ttsRefMiniWave');
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 260;
    const h = cv.clientHeight || 26;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const peaks = ttsRefAudio.peaks;
    const count = peaks ? peaks.length : 84;
    const step = w / count;
    const mid = h / 2;
    for (let i = 0; i < count; i++) {
      const amp = peaks ? peaks[i] : 0.14;
      const bh = Math.max(2, amp * (h - 6));
      ctx.fillStyle = state.tts.playingRef ? '#d99b43' : '#61aed6';
      ctx.fillRect(i * step, mid - bh / 2, Math.max(1.2, step * 0.56), bh);
    }
  }

  function drawTtsTakeWave() {
    const cv = document.getElementById('ttsTakeWave');
    if (!cv) return;
    const take = state.tts.takes.find((t) => t.id === state.tts.activeTakeId);
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 340;
    const h = cv.clientHeight || 82;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const mid = h / 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(w, mid);
    ctx.stroke();

    if (!take || !take.peaks) {
      ctx.fillStyle = 'rgba(146,146,158,0.5)';
      ctx.font = '11.5px sans-serif';
      ctx.fillText('合成完成后将在此呈现 24 kHz 真实语音波形', 14, mid + 4);
      return;
    }
    const peaks = take.peaks;
    const step = w / peaks.length;
    const barW = Math.max(1.2, step * 0.58);
    for (let i = 0; i < peaks.length; i++) {
      const played = i / peaks.length <= state.tts.playProgress;
      const bh = Math.max(2, peaks[i] * (h - 14));
      ctx.fillStyle = played ? '#d99b43' : 'rgba(217,155,67,0.32)';
      ctx.fillRect(i * step, mid - bh / 2, barW, bh);
    }
    const px = Math.round(state.tts.playProgress * w) + 0.5;
    ctx.strokeStyle = '#ededf0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }

  function syncTtsTakePlayerUI() {
    const btn = document.getElementById('btnTtsPlayTake');
    if (btn) {
      btn.classList.toggle('playing', state.tts.playingTake);
      btn.innerHTML = state.tts.playingTake ? `${ICONS.pause} 暂停` : `${ICONS.play} 试听`;
    }
    const take = state.tts.takes.find((t) => t.id === state.tts.activeTakeId);
    const timeEl = document.getElementById('ttsTakeTime');
    if (timeEl && take) {
      timeEl.textContent = `${fmtTime(state.tts.playProgress * take.durationSec, true)} / ${fmtTime(take.durationSec, true)}`;
    }
    drawTtsTakeWave();
  }

  function toggleTtsTakePlayback(takeId = null, startRatio = null) {
    const targetId = takeId || state.tts.activeTakeId;
    const take = state.tts.takes.find((t) => t.id === targetId);
    if (!take || !take.buffer) {
      toast('音频尚未加载完成');
      return;
    }
    if (state.tts.playingTake && targetId === state.tts.activeTakeId && startRatio === null) {
      stopTtsTakePlayback();
      syncTtsTakePlayerUI();
      return;
    }
    stopPlayback();
    stopTtsRefPlayback();
    stopTtsTakePlayback();

    state.tts.activeTakeId = take.id;
    const ratio = startRatio !== null ? Math.max(0, Math.min(0.99, startRatio)) : (state.tts.playProgress >= 0.99 ? 0 : state.tts.playProgress);
    const offsetSec = ratio * take.buffer.duration;

    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const src = audioCtx.createBufferSource();
    src.buffer = take.buffer;
    const gain = audioCtx.createGain();
    gain.gain.value = state.masterVolume;
    src.connect(gain);
    gain.connect(audioCtx.destination);
    src.start(0, offsetSec);

    ttsTakeSourceNode = src;
    state.tts.playingTake = true;
    state.tts.playProgress = ratio;
    const t0 = audioCtx.currentTime - offsetSec;

    src.onended = () => {
      if (ttsTakeSourceNode === src && state.tts.playingTake) {
        stopTtsTakePlayback();
        state.tts.playProgress = 0;
        syncTtsTakePlayerUI();
      }
    };
    ttsTakeTimer = setInterval(() => {
      state.tts.playProgress = Math.min(1, (audioCtx.currentTime - t0) / take.buffer.duration);
      syncTtsTakePlayerUI();
    }, 45);
    if (state.page === 'tts' && takeId && takeId !== state.tts.activeTakeId) renderStage();
    else syncTtsTakePlayerUI();
  }

  async function handleTtsSynthesize() {
    const t = state.tts;
    if (!state.backendLive) { toast('请先连接本地后端服务'); return; }
    if (!t.promptArtifact) { toast('请先上传、录制或从音色库选择一段参考干声（≤30秒）'); return; }
    const text = (t.text || '').trim();
    if (!text) { toast('请输入要合成的配音台词'); return; }
    if (t.mode === 'zero_shot' && !(t.promptText || '').trim()) {
      toast('零样本克隆模式需要填写参考音频里说的原文（或切换到跨语种自由朗读模式）');
      return;
    }
    if (t.mode === 'instruct' && !(t.instruction || '').trim()) {
      toast('指令语气模式需要填写配音风格指令');
      return;
    }

    stopPlayback();
    stopTtsRefPlayback();
    stopTtsTakePlayback();
    t.errorMsg = '';
    t.busy = true;
    t.progress = 8;
    t.elapsed = 0;
    t.statusMsg = '正在提交 CosyVoice3 合成任务...';
    const startTs = Date.now();
    clearInterval(ttsBusyTimer);
    ttsBusyTimer = setInterval(() => {
      t.elapsed = Number(((Date.now() - startTs) / 1000).toFixed(1));
      const el = document.getElementById('ttsBusyElapsed');
      if (el) el.textContent = `${t.elapsed.toFixed(1)}s`;
    }, 200);
    if (state.page === 'tts') renderStage();

    try {
      const pid = await ensureTtsProject();
      const payload = {
        model_id: t.modelId || 'cosyvoice3-fun-0.5b',
        text,
        mode: t.mode,
        prompt_artifact_id: t.promptArtifact.id,
        speed: Number(t.speed) || 1.0,
        fp16: Boolean(t.fp16),
        text_frontend: Boolean(t.textFrontend),
      };
      if (t.mode === 'zero_shot') payload.prompt_text = t.promptText.trim();
      if (t.mode === 'instruct') payload.instruction = t.instruction.trim();
      if (String(t.seed).trim() !== '' && Number.isFinite(Number(t.seed))) {
        payload.seed = Math.max(0, Math.floor(Number(t.seed)));
      }

      const job = await apiFetch(`/api/v1/projects/${pid}/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      let finished = null;
      while (true) {
        const cur = await apiFetch(`/api/v1/jobs/${job.id}`);
        t.progress = cur.progress ?? t.progress;
        t.statusMsg = cur.message || 'CosyVoice3 正在合成语音...';
        const msgEl = document.getElementById('ttsBusyMsg');
        const fillEl = document.getElementById('ttsBusyFill');
        const pctEl = document.getElementById('ttsBusyPct');
        if (msgEl) msgEl.textContent = t.statusMsg;
        if (fillEl) fillEl.style.width = `${Math.max(10, t.progress)}%`;
        if (pctEl) pctEl.textContent = `${t.progress}%`;
        if (cur.status === 'completed') { finished = cur; break; }
        if (cur.status === 'failed' || cur.status === 'cancelled') {
          throw new Error(cur.error_message || cur.message || '语音合成失败');
        }
        await new Promise((r) => setTimeout(r, 700));
      }

      const artId = finished.metrics?.tts_artifact_id;
      if (!artId) throw new Error('后端未返回 tts_artifact_id');
      t.statusMsg = '合成完成，正在解码 24 kHz 波形...';
      const res = await fetch(artifactDownloadUrl(artId), { headers: apiHeaders() });
      if (!res.ok) throw new Error(`下载合成音频失败 (HTTP ${res.status})`);
      const decoded = await decodeAudioToPeaks(await res.arrayBuffer(), 180);
      const elapsedSec = Number(((Date.now() - startTs) / 1000).toFixed(1));

      const take = {
        id: artId,
        filename: `cosyvoice_${artId.slice(0, 8)}.wav`,
        mode: t.mode,
        text,
        speed: Number(t.speed) || 1.0,
        durationSec: decoded.buffer.duration,
        sampleRate: finished.metrics?.sample_rate || t.caps?.sample_rate || 24000,
        elapsedSec,
        createdAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        buffer: decoded.buffer,
        peaks: decoded.peaks,
      };
      t.takes.unshift(take);
      t.activeTakeId = take.id;
      t.playProgress = 0;
      t.statusMsg = `合成完成（耗时 ${elapsedSec} 秒）`;
      logLine(`[文本配音] 合成完成 artifact=${artId.slice(0, 8)} (${decoded.buffer.duration.toFixed(1)}s)`);
      toast(`配音合成完成（${decoded.buffer.duration.toFixed(1)} 秒）`);
      refreshProjectList();
      t.busy = false;
      clearInterval(ttsBusyTimer);
      if (state.page === 'tts') renderStage();
      toggleTtsTakePlayback(take.id, 0);
    } catch (err) {
      t.errorMsg = err.message;
      t.statusMsg = '合成失败';
      t.busy = false;
      clearInterval(ttsBusyTimer);
      toast(`配音合成失败：${err.message}`);
      if (state.page === 'tts') renderStage();
    }
  }

  async function openTtsProjectFromBackend(project) {
    stopPlayback();
    stopTtsRefPlayback();
    stopTtsTakePlayback();
    state.page = 'tts';
    syncRail();
    state.tts.projectId = project.id;
    state.tts.projectName = project.name;
    state.tts.takes = [];
    state.tts.activeTakeId = null;
    state.tts.errorMsg = '';
    toast(`正在载入配音项目「${project.name}」...`);

    try {
      const res = await apiFetch(`/api/v1/projects/${project.id}/artifacts`);
      const items = res.items || [];
      const refs = items.filter((a) => a.kind === 'reference');
      const ttsArts = items.filter((a) => a.kind === 'tts').reverse();

      if (refs.length) {
        const lastRef = refs[refs.length - 1];
        state.tts.promptArtifact = lastRef;
        state.tts.refName = lastRef.filename;
        state.tts.refDurationSec = lastRef.duration_ms ? Number((lastRef.duration_ms / 1000).toFixed(1)) : 0;
        state.tts.refSampleRate = lastRef.sample_rate ? `${(lastRef.sample_rate / 1000).toFixed(1)} kHz` : '--';
        state.tts.refSizeKb = lastRef.size_bytes ? Math.round(lastRef.size_bytes / 1024) : 0;
        try {
          const rRes = await fetch(artifactDownloadUrl(lastRef.id), { headers: apiHeaders() });
          if (rRes.ok) ttsRefAudio = await decodeAudioToPeaks(await rRes.arrayBuffer(), 96);
        } catch {}
      }

      for (const a of ttsArts.slice(0, 12)) {
        try {
          const aRes = await fetch(artifactDownloadUrl(a.id), { headers: apiHeaders() });
          if (!aRes.ok) continue;
          const decoded = await decodeAudioToPeaks(await aRes.arrayBuffer(), 180);
          state.tts.takes.push({
            id: a.id,
            filename: a.filename,
            mode: 'tts',
            text: a.filename,
            speed: 1.0,
            durationSec: decoded.buffer.duration,
            sampleRate: a.sample_rate || state.tts.caps?.sample_rate || 24000,
            elapsedSec: null,
            createdAt: a.created_at ? new Date(a.created_at).toLocaleTimeString('zh-CN', { hour12: false }) : '',
            buffer: decoded.buffer,
            peaks: decoded.peaks,
          });
        } catch {}
      }
      if (state.tts.takes.length) state.tts.activeTakeId = state.tts.takes[0].id;
    } catch (err) {
      toast(`加载配音项目失败：${err.message}`);
    }
    renderStage();
  }

  function renderTts(root) {
    wbMounted = false;
    const t = state.tts;
    const caps = t.caps;
    const ttsModels = state.models.filter((m) => m.engine === 'cosyvoice');
    const activeTake = t.takes.find((x) => x.id === t.activeTakeId) || null;
    const modeLabels = { zero_shot: '零样本', cross_lingual: '跨语种', instruct: '指令', tts: '已生成' };
    const quickInstructions = [
      ['温柔旁白', '用温柔沉稳的旁白腔缓慢朗读'],
      ['轻快笑意', '用轻快热情、带一点笑意的语气朗读'],
      ['磁性播音', '用低沉磁性的播音腔清晰朗读'],
      ['贴近耳语', '用贴近麦克风的轻声耳语感觉朗读'],
      ['自然口语', '用自然放松的日常聊天口吻说出来'],
    ];
    const vaultItems = state.referenceVault;

    root.innerHTML = `
      <div class="tts-shell">
        <!-- 40px Studio Sub-Toolbar (matches Song Workbench step-toolbar rhythm) -->
        <div class="tts-topbar">
          <div class="tts-topbar-left">
            <span class="tts-title">文本配音</span>
            <span class="slash-sep">/</span>
            <span class="tts-model-status mono">
              <span class="status-dot ${caps?.available ? 'green' : ''}"></span>
              ${caps?.available ? `${caps.model_id || 'cosyvoice3-fun-0.5b'} · ${(caps.sample_rate || 24000) / 1000} kHz` : '检测模型中'}
            </span>
          </div>
          <div class="seg" role="group" aria-label="配音模式">
            <button type="button" class="seg-item ${t.mode === 'zero_shot' ? 'active' : ''}" data-tts-mode="zero_shot">零样本克隆</button>
            <button type="button" class="seg-item ${t.mode === 'cross_lingual' ? 'active' : ''}" data-tts-mode="cross_lingual">跨语种朗读</button>
            <button type="button" class="seg-item ${t.mode === 'instruct' ? 'active' : ''}" data-tts-mode="instruct">指令控制</button>
          </div>
        </div>

        <div class="tts-body">
          <!-- Left Main Editorial Script Canvas + Wide Waveform Result Deck -->
          <section class="tts-canvas">
            ${t.errorMsg ? `<div style="padding:8px 24px;border-bottom:1px solid rgba(224,108,117,0.3);background:rgba(224,108,117,0.08);color:#f0959c;font-size:12px">${t.errorMsg}</div>` : ''}

            ${
              t.mode === 'zero_shot'
                ? `<div class="tts-prompt-strip">
                     <div class="tts-prompt-row">
                       <span class="tts-prompt-label">参考原文</span>
                       <input id="ttsPromptText" class="tts-inline-input" placeholder="填写右侧参考音频里实际说出的文字，零样本克隆音色还原度最高" value="${(t.promptText || '').replace(/"/g, '&quot;')}" />
                     </div>
                   </div>`
                : t.mode === 'instruct'
                ? `<div class="tts-prompt-strip">
                     <div class="tts-prompt-row">
                       <span class="tts-prompt-label">语气指令</span>
                       <input id="ttsInstructInput" class="tts-inline-input" placeholder="例如：用温柔沉稳的旁白腔缓慢朗读" value="${(t.instruction || '').replace(/"/g, '&quot;')}" />
                     </div>
                     <div class="tts-chip-row" style="padding-left:58px">
                       ${quickInstructions.map(([tag, ins]) => `<button type="button" class="tts-quick-chip ${t.instruction === ins ? 'active' : ''}" data-tts-ins="${ins}">${tag}</button>`).join('')}
                     </div>
                   </div>`
                : ''
            }

            <div class="tts-editor-wrap">
              <div class="tts-editor-meta">
                <div style="display:flex;align-items:center;gap:10px">
                  <span style="font-size:11.5px;font-weight:500;color:var(--text-3)">配音台词</span>
                  <span id="ttsCharCount" class="mono" style="font-size:11px;color:var(--text-3)">${(t.text || '').length} / 10000</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px">
                  <button id="btnTtsSample" class="tts-quick-chip" type="button">填入示例</button>
                  <button id="btnTtsClearText" class="tts-quick-chip" type="button">清空</button>
                </div>
              </div>
              <textarea id="ttsTextArea" class="tts-script-textarea" maxlength="10000" placeholder="在此输入需要朗读或配音的中文、英文、日文或混合台词...">${t.text || ''}</textarea>
            </div>

            <!-- Wide Integrated Waveform Output & Synthesis Action Deck -->
            <div class="tts-result-deck">
              ${
                t.busy
                  ? `<div style="display:flex;flex-direction:column;gap:6px">
                       <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px">
                         <span style="display:inline-flex;align-items:center;gap:8px;color:var(--text-1)">
                           <span class="spin-ring" style="color:var(--tungsten)"></span>
                           <span id="ttsBusyMsg">${t.statusMsg}</span>
                         </span>
                         <span class="mono" style="font-size:11px;color:var(--tungsten)">
                           <span id="ttsBusyElapsed">${t.elapsed.toFixed(1)}s</span> · <span id="ttsBusyPct">${t.progress}%</span>
                         </span>
                       </div>
                       <div class="active-job-progress"><div id="ttsBusyFill" class="active-job-progress-fill" style="width:${Math.max(10, t.progress)}%"></div></div>
                     </div>`
                  : `<div style="display:flex;flex-direction:column;gap:8px">
                       <div style="display:flex;justify-content:space-between;align-items:center">
                         <div style="display:flex;align-items:center;gap:10px">
                           ${
                             activeTake
                               ? `<button id="btnTtsPlayTake" class="btn ${t.playingTake ? 'btn-accent' : ''}" type="button" style="height:26px;padding:0 10px;font-size:12px">
                                    ${t.playingTake ? `${ICONS.pause} 暂停` : `${ICONS.play} 试听`}
                                  </button>
                                  <a class="btn btn-ghost" href="${artifactDownloadUrl(activeTake.id)}" download="${activeTake.filename}" style="height:26px;padding:0 9px;font-size:12px;text-decoration:none">${ICONS.download} 下载 WAV</a>`
                               : `<span style="font-size:11.5px;color:var(--text-3)">合成结果波形试听</span>`
                           }
                         </div>
                         <span id="ttsTakeTime" class="mono" style="font-size:11px;color:var(--text-3)">
                           ${activeTake ? `${fmtTime(t.playProgress * activeTake.durationSec, true)} / ${fmtTime(activeTake.durationSec, true)} · ${(activeTake.sampleRate / 1000).toFixed(1)} kHz` : '24.0 kHz · 单声道 WAV'}
                         </span>
                       </div>
                       <div id="ttsWaveWrap" class="tts-wave-box" title="点击波形任意位置跳转试听">
                         <canvas id="ttsTakeWave" style="width:100%;height:100%;display:block"></canvas>
                       </div>
                     </div>`
              }

              <div class="tts-action-bar">
                <div style="font-size:12px;color:var(--text-3);display:flex;align-items:center;gap:8px;min-width:0">
                  <span class="status-dot ${t.promptArtifact ? 'green' : ''}"></span>
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                    ${t.promptArtifact ? `参考音色：${t.refName}（${t.refDurationSec}s）` : '请在右侧选择、上传或录制一段 ≤ 30 秒参考干声'}
                  </span>
                </div>
                <button id="btnTtsSynth" class="btn ${t.busy ? 'btn-accent' : 'btn-primary'}" type="button" style="height:32px;padding:0 18px" ${t.busy || !state.backendLive ? 'disabled' : ''}>
                  ${
                    t.busy
                      ? `<span class="spin-ring"></span> 正在合成...`
                      : `${ICONS.play} 合成配音`
                  }
                </button>
              </div>
            </div>
          </section>

          <!-- Right 320px Precision Inspector Rail (Voice + Params + Takes) -->
          <aside class="tts-rail">
            <!-- 1. Reference Voice Picker -->
            <div id="ttsRefDropBox" class="tts-rail-sec">
              <div class="tts-sec-head">
                <span>目标参考音色</span>
                <div style="display:flex;gap:4px">
                  <button id="btnTtsUpRef" class="tts-quick-chip" type="button">上传</button>
                  <button id="btnTtsRecRef" class="tts-quick-chip ${t.recording ? 'active' : ''}" type="button" style="${t.recording ? 'color:var(--red);border-color:rgba(224,108,117,0.5)' : ''}">
                    ${t.recording ? `停止 <span id="ttsRecTimer" class="mono">${t.recSec.toFixed(1)}s</span>` : '录制'}
                  </button>
                  <input id="ttsRefInput" type="file" accept=".wav,.mp3,.flac,.m4a,.ogg,.opus,audio/*" style="display:none" />
                </div>
              </div>

              ${
                t.refName
                  ? `<div class="tts-voice-card ready">
                       <div style="display:flex;align-items:center;gap:8px">
                         <button id="btnTtsPlayRef" class="t-btn ${t.playingRef ? 'playing' : ''}" type="button" style="width:24px;height:24px;border:1px solid var(--line-2);border-radius:4px;flex-shrink:0">
                           ${t.playingRef ? ICONS.pause : ICONS.play}
                         </button>
                         <div style="min-width:0;flex:1">
                           <div style="font-size:12px;font-weight:500;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${t.refName}</div>
                           <div class="mono" style="font-size:10.5px;color:var(--text-3)">${t.refDurationSec} 秒 · ${t.refSampleRate}</div>
                         </div>
                         <button id="btnTtsTrimRef" class="tts-quick-chip" type="button" style="height:22px;padding:0 6px" title="手动裁剪该参考音频">裁剪</button>
                         <button id="btnTtsClearRef" class="btn btn-ghost" type="button" style="height:22px;padding:0 5px" title="移除">${ICONS.trash}</button>
                       </div>
                       <canvas id="ttsRefMiniWave" style="width:100%;height:22px;display:block"></canvas>
                     </div>`
                  : `<div id="ttsRefDropHint" class="tts-voice-card" style="border-style:dashed;cursor:pointer;padding:12px;text-align:center;color:var(--text-3);font-size:11.5px">
                       拖入或点击上传 ≤ 30 秒干声
                     </div>`
              }

              ${
                vaultItems.length
                  ? `<div style="display:flex;flex-direction:column;gap:4px">
                       <div style="font-size:10.5px;color:var(--text-3)">历史音色库</div>
                       <div class="tts-vault-list">
                         ${vaultItems
                           .slice(0, 6)
                           .map((v) => {
                             const selected = t.refName === v.filename;
                             return `
                               <button type="button" class="tts-vault-row ${selected ? 'active' : ''}" data-tts-vault="${v.artifactId}" title="点击复用「${v.displayName}」${v.durationSec > 30 ? '（超过30秒将自动弹出裁剪框）' : ''}">
                                 <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1">${v.pinned ? '★ ' : ''}${v.displayName}</span>
                                 <span class="mono" style="font-size:10.5px;color:${v.durationSec > 30 ? 'var(--tungsten)' : 'var(--text-3)'};flex-shrink:0">${v.durationSec}s${v.durationSec > 30 ? ' · 裁剪' : ''}</span>
                               </button>`;
                           })
                           .join('')}
                       </div>
                     </div>`
                  : ''
              }
            </div>

            <!-- 2. Synthesis Parameters -->
            <div class="tts-rail-sec">
              <div class="tts-sec-head">
                <span>合成参数</span>
                <span class="mono" style="font-size:10.5px">CosyVoice3</span>
              </div>

              <div class="tts-param-row">
                <div class="fusion-slider-head">
                  <span>朗读语速</span>
                  <span id="ttsSpeedVal" class="mono" style="color:var(--text-1)">${Number(t.speed).toFixed(2)}×</span>
                </div>
                <input id="ttsSpeedRng" type="range" min="0.5" max="2.0" step="0.05" value="${t.speed}" style="width:100%" />
              </div>

              <div style="display:grid;grid-template-columns:1.35fr 0.85fr;gap:8px">
                <div>
                  <div style="font-size:11px;color:var(--text-3);margin-bottom:4px">合成模型</div>
                  <select id="ttsModelSel" class="field-select" style="height:28px;font-size:11.5px">
                    ${
                      ttsModels.length
                        ? ttsModels.map((m) => `<option value="${m.id}" ${t.modelId === m.id ? 'selected' : ''}>${m.name}</option>`).join('')
                        : `<option value="cosyvoice3-fun-0.5b">CosyVoice3 Fun 0.5B</option>`
                    }
                  </select>
                </div>
                <div>
                  <div style="font-size:11px;color:var(--text-3);margin-bottom:4px">随机种子</div>
                  <input id="ttsSeedInput" class="field-input mono" type="number" min="0" placeholder="随机" value="${t.seed}" style="height:28px;font-size:11.5px" />
                </div>
              </div>

              <label class="tts-toggle-row">
                <span>FP16 显卡加速</span>
                <input type="checkbox" id="ttsChkFp16" ${t.fp16 ? 'checked' : ''} />
              </label>
              <label class="tts-toggle-row" title="Windows 本地环境建议默认关闭以避免外部依赖报错">
                <span>文本正则前端</span>
                <input type="checkbox" id="ttsChkFront" ${t.textFrontend ? 'checked' : ''} />
              </label>
            </div>

            <!-- 3. Takes History -->
            <div class="tts-rail-sec grow">
              <div class="tts-sec-head">
                <span>成片记录（${t.takes.length}）</span>
                <span class="mono" style="font-size:10.5px">${t.projectId ? t.projectId.slice(0, 8) : '--'}</span>
              </div>
              ${
                t.takes.length === 0
                  ? `<div style="font-size:11.5px;color:var(--text-3);line-height:1.5;padding:6px 0">
                       合成完成后会按序号保留每个版本，方便对比挑选和下载。
                     </div>`
                  : `<div style="display:flex;flex-direction:column;gap:6px">
                       ${t.takes
                         .map((item, idx) => {
                           const isCur = item.id === t.activeTakeId;
                           const isPlayingThis = isCur && t.playingTake;
                           return `
                             <div class="tts-take-row ${isCur ? 'active' : ''}">
                               <div style="min-width:0;flex:1;cursor:pointer" data-tts-select="${item.id}">
                                 <div style="display:flex;align-items:center;gap:6px">
                                   <span class="mono" style="font-size:10.5px;color:var(--tungsten)">#${String(t.takes.length - idx).padStart(2, '0')}</span>
                                   <span style="font-size:10.5px;color:var(--text-3)">${modeLabels[item.mode] || item.mode}</span>
                                   <span class="mono" style="font-size:10.5px;color:var(--text-3)">${item.durationSec.toFixed(1)}s</span>
                                 </div>
                                 <div style="font-size:11.5px;color:var(--text-1);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${item.text}</div>
                               </div>
                               <div style="display:flex;gap:4px;flex-shrink:0">
                                 <button class="btn" style="height:24px;padding:0 7px" data-tts-play="${item.id}" type="button">${isPlayingThis ? ICONS.pause : ICONS.play}</button>
                                 <a class="btn btn-ghost" style="height:24px;padding:0 6px;text-decoration:none" href="${artifactDownloadUrl(item.id)}" download="${item.filename}" title="下载 WAV">${ICONS.download}</a>
                               </div>
                             </div>`;
                         })
                         .join('')}
                     </div>`
              }
            </div>
          </aside>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-tts-mode]').forEach((b) => (b.onclick = () => {
      t.mode = b.dataset.ttsMode;
      t.errorMsg = '';
      renderStage();
    }));

    const refInp = document.getElementById('ttsRefInput');
    document.getElementById('btnTtsUpRef').onclick = () => refInp.click();
    refInp.onchange = (e) => handleTtsReferenceUpload(e.target.files[0]);
    const dropHint = document.getElementById('ttsRefDropHint');
    if (dropHint) dropHint.onclick = () => refInp.click();
    const dropBox = document.getElementById('ttsRefDropBox');
    if (dropBox) {
      dropBox.ondragover = (e) => { e.preventDefault(); dropBox.style.background = 'rgba(255,255,255,0.025)'; };
      dropBox.ondragleave = () => { dropBox.style.background = ''; };
      dropBox.ondrop = (e) => { e.preventDefault(); dropBox.style.background = ''; handleTtsReferenceUpload(e.dataTransfer.files[0]); };
    }
    document.getElementById('btnTtsRecRef').onclick = toggleTtsRefRecording;
    const playRefBtn = document.getElementById('btnTtsPlayRef');
    if (playRefBtn) playRefBtn.onclick = toggleTtsRefPlayback;
    const trimRefBtn = document.getElementById('btnTtsTrimRef');
    if (trimRefBtn) trimRefBtn.onclick = () => {
      if (!ttsRefAudio.buffer) { toast('参考音频缓冲尚未加载'); return; }
      openAudioCropper({
        buffer: ttsRefAudio.buffer,
        filename: t.refName || 'reference.wav',
        maxSec: Math.min(29.5, ttsRefAudio.buffer.duration),
        onConfirm: async (croppedWav) => { await handleTtsReferenceUpload(croppedWav); },
      });
    };
    const clearRefBtn = document.getElementById('btnTtsClearRef');
    if (clearRefBtn) clearRefBtn.onclick = () => {
      stopTtsRefPlayback();
      t.promptArtifact = null;
      t.refName = '';
      ttsRefAudio = { buffer: null, peaks: null };
      renderStage();
    };
    root.querySelectorAll('[data-tts-vault]').forEach((b) => (b.onclick = () => {
      const item = state.referenceVault.find((x) => x.artifactId === b.dataset.ttsVault);
      if (item) reuseVaultReferenceInTts(item);
    }));

    const ptInp = document.getElementById('ttsPromptText');
    if (ptInp) ptInp.oninput = (e) => { t.promptText = e.target.value; };
    const insInp = document.getElementById('ttsInstructInput');
    if (insInp) insInp.oninput = (e) => { t.instruction = e.target.value; };
    root.querySelectorAll('[data-tts-ins]').forEach((b) => (b.onclick = () => {
      t.instruction = b.dataset.ttsIns;
      if (insInp) insInp.value = t.instruction;
      root.querySelectorAll('[data-tts-ins]').forEach((x) => x.classList.toggle('active', x.dataset.ttsIns === t.instruction));
    }));

    const ta = document.getElementById('ttsTextArea');
    ta.oninput = (e) => {
      t.text = e.target.value;
      const cc = document.getElementById('ttsCharCount');
      if (cc) cc.textContent = `${t.text.length} / 10000`;
    };
    document.getElementById('btnTtsSample').onclick = () => {
      t.text = '夜色渐深，窗外的霓虹在雨雾中缓缓晕开。欢迎回到声音研究中心，让每一段声音都拥有独一无二的温度与质感。';
      ta.value = t.text;
      document.getElementById('ttsCharCount').textContent = `${t.text.length} / 10000`;
    };
    document.getElementById('btnTtsClearText').onclick = () => {
      t.text = '';
      ta.value = '';
      document.getElementById('ttsCharCount').textContent = '0 / 10000';
    };

    document.getElementById('ttsSpeedRng').oninput = (e) => {
      t.speed = Number(e.target.value);
      document.getElementById('ttsSpeedVal').textContent = `${t.speed.toFixed(2)}×`;
    };
    document.getElementById('ttsSeedInput').oninput = (e) => { t.seed = e.target.value; };
    document.getElementById('ttsModelSel').onchange = (e) => { t.modelId = e.target.value; };
    document.getElementById('ttsChkFp16').onchange = (e) => { t.fp16 = e.target.checked; };
    document.getElementById('ttsChkFront').onchange = (e) => { t.textFrontend = e.target.checked; };
    document.getElementById('btnTtsSynth').onclick = handleTtsSynthesize;

    const btnPlayTake = document.getElementById('btnTtsPlayTake');
    if (btnPlayTake) btnPlayTake.onclick = () => toggleTtsTakePlayback();
    const waveWrap = document.getElementById('ttsWaveWrap');
    if (waveWrap) {
      waveWrap.onclick = (e) => {
        if (!activeTake) return;
        const rect = waveWrap.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(0.99, (e.clientX - rect.left) / rect.width));
        toggleTtsTakePlayback(activeTake.id, ratio);
      };
    }
    root.querySelectorAll('[data-tts-select]').forEach((el) => (el.onclick = () => {
      stopTtsTakePlayback();
      t.activeTakeId = el.dataset.ttsSelect;
      t.playProgress = 0;
      renderStage();
    }));
    root.querySelectorAll('[data-tts-play]').forEach((b) => (b.onclick = () => {
      const id = b.dataset.ttsPlay;
      if (id === t.activeTakeId && t.playingTake) {
        stopTtsTakePlayback();
        renderStage();
      } else {
        t.activeTakeId = id;
        t.playProgress = 0;
        renderStage();
        toggleTtsTakePlayback(id, 0);
      }
    }));

    drawTtsRefMiniWave();
    drawTtsTakeWave();
  }

  function renderVoices(root) {
    wbMounted = false;
    const hiddenCount = readHiddenVoiceSet().size;

    const getFilteredVoices = () => {
      const q = (state.vaultQuery || '').trim().toLowerCase();
      let list = state.referenceVault.filter((v) => {
        if (state.vaultFilter === 'pinned' && !v.pinned) return false;
        if (state.vaultFilter === 'short' && v.durationSec > 30) return false;
        if (!q) return true;
        const hay = `${v.displayName} ${v.filename} ${(v.tags || []).join(' ')} ${v.note || ''} ${v.promptText || ''} ${v.projectName}`.toLowerCase();
        return hay.includes(q);
      });
      list = [...list];
      if (state.vaultSort === 'duration') list.sort((a, b) => a.durationSec - b.durationSec);
      else if (state.vaultSort === 'name') list.sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh-CN'));
      else list.sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : (b.createdAt || '').localeCompare(a.createdAt || '')));
      return list;
    };

    const editIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
    const starIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
    const trimIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>';

    root.innerHTML = `
      <div class="vault-shell">
        <div class="vault-toolbar">
          <div class="tts-topbar-left">
            <span class="tts-title">音色库</span>
            <span class="slash-sep">/</span>
            <span id="vTotalLabel" class="mono" style="font-size:11px;color:var(--text-3)">共 ${state.referenceVault.length} 个音色 · 全站通用（歌曲 / 实时 / 配音）</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            ${
              hiddenCount > 0
                ? `<button id="vRestoreHidden" class="btn btn-ghost" type="button" style="height:28px;font-size:11.5px">恢复已移除 (${hiddenCount})</button>`
                : ''
            }
            <button id="vRefresh" class="btn" type="button" style="height:28px">${ICONS.refresh} 重新汇总</button>
            <button id="vCreateNew" class="btn btn-primary" type="button" style="height:28px">${ICONS.upload} 新建音色</button>
          </div>
        </div>

        <div class="vault-filter-bar">
          <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:240px">
            <input id="vSearchInput" class="field-input" style="max-width:280px;height:28px" placeholder="搜索名称、标签、原文件名、备注..." value="${(state.vaultQuery || '').replace(/"/g, '&quot;')}" />
            <div class="seg">
              <button type="button" class="seg-item ${state.vaultFilter === 'all' ? 'active' : ''}" data-vf="all">全部</button>
              <button type="button" class="seg-item ${state.vaultFilter === 'pinned' ? 'active' : ''}" data-vf="pinned">收藏置顶</button>
              <button type="button" class="seg-item ${state.vaultFilter === 'short' ? 'active' : ''}" data-vf="short">适合配音 ≤30s</button>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <span style="font-size:11px;color:var(--text-3)">排序</span>
            <select id="vSortSel" class="field-select" style="width:136px;height:28px;font-size:11.5px">
              <option value="default" ${state.vaultSort === 'default' ? 'selected' : ''}>收藏优先 · 最新</option>
              <option value="duration" ${state.vaultSort === 'duration' ? 'selected' : ''}>时长由短到长</option>
              <option value="name" ${state.vaultSort === 'name' ? 'selected' : ''}>名称 A–Z</option>
            </select>
          </div>
        </div>

        <div class="scroll-page" style="padding:18px 20px 28px">
          <div id="vCardsContainer"></div>
        </div>
      </div>
    `;

    const renderCards = () => {
      const box = document.getElementById('vCardsContainer');
      const totalLbl = document.getElementById('vTotalLabel');
      const items = getFilteredVoices();
      if (totalLbl) totalLbl.textContent = `显示 ${items.length} / 共 ${state.referenceVault.length} 个音色 · 全站通用（歌曲 / 实时 / 配音）`;
      if (!box) return;

      if (!items.length) {
        box.innerHTML = `
          <div class="surface" style="padding:32px;text-align:center;color:var(--text-2)">
            ${state.referenceVault.length === 0 ? '暂无参考音色 — 点击右上角「新建音色」上传一段干声并命名即可开始管理。' : '没有匹配当前搜索/筛选条件的音色。'}
          </div>`;
        return;
      }

      box.innerHTML = `
        <div class="vault-grid">
          ${items
            .map((v) => {
              const playing = state.vaultPlayingId === v.artifactId;
              const coverSrc = VOICE_COVERS[(v.coverIdx || 0) % VOICE_COVERS.length];
              return `
                <article class="vault-card">
                  <div class="vault-art" style="max-height:132px">
                    <img src="${coverSrc}" alt="" />
                    <span class="chip mono" style="position:absolute;top:9px;left:9px;background:rgba(10,10,12,0.82)">${v.durationSec} 秒${v.durationSec > 30 ? ' · 偏长' : ''}</span>
                    <div class="vault-card-actions">
                      <button class="vault-icon-btn ${v.pinned ? 'pinned' : ''}" data-vpin="${v.sig}" type="button" title="${v.pinned ? '取消置顶' : '收藏置顶'}">${starIcon}</button>
                      <button class="vault-icon-btn" data-vedit="${v.sig}" type="button" title="编辑名称 / 标签 / 参考原文">${editIcon}</button>
                      <button class="vault-icon-btn" data-vtrim="${v.artifactId}" type="button" title="裁剪并另存为精选音色">${trimIcon}</button>
                      <button class="vault-icon-btn danger" data-vdel="${v.sig}" type="button" title="${v.standalone ? '彻底删除该音色' : '从音色库移除'}">${ICONS.trash}</button>
                    </div>
                  </div>
                  <div style="padding:12px 13px;display:flex;flex-direction:column;gap:8px;flex:1">
                    <div>
                      <div style="font-size:13.5px;font-weight:600;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${v.displayName}（原文件：${v.filename}）">${v.displayName}</div>
                      <div class="mono" style="font-size:10.5px;color:var(--text-3);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                        ${v.sampleRate} · ${v.sizeKb} KB${v.note ? ` · ${v.note}` : ` · ${v.filename}`}
                      </div>
                    </div>
                    ${
                      v.tags?.length || v.promptText
                        ? `<div class="vault-tags">
                             ${(v.tags || []).slice(0, 4).map((tg) => `<span class="vault-tag">${tg}</span>`).join('')}
                             ${v.promptText ? `<span class="vault-tag" style="color:var(--tungsten)" title="已保存参考原文：${v.promptText}">已配原文</span>` : ''}
                           </div>`
                        : ''
                    }
                    <div style="display:flex;gap:6px;margin-top:auto;padding-top:4px">
                      <button class="btn" data-vplay="${v.artifactId}" type="button">${playing ? ICONS.pause : ICONS.play} ${playing ? '停止' : '试听'}</button>
                      <button class="btn btn-primary" style="flex:1" data-vuse="${v.artifactId}" type="button">歌曲</button>
                      <button class="btn" data-vtts="${v.artifactId}" type="button" title="用于文本配音">配音</button>
                      <button class="btn" data-vrt="${v.artifactId}" type="button" title="用于实时变声">实时</button>
                    </div>
                  </div>
                </article>`;
            })
            .join('')}
        </div>
      `;

      box.querySelectorAll('[data-vpin]').forEach((b) => (b.onclick = () => {
        const item = state.referenceVault.find((x) => x.sig === b.dataset.vpin);
        if (!item) return;
        saveVoiceMeta(item.sig, { pinned: !item.pinned });
        renderCards();
        toast(item.pinned ? '已取消置顶' : `已收藏置顶「${item.displayName}」`);
      }));
      box.querySelectorAll('[data-vedit]').forEach((b) => (b.onclick = () => {
        const item = state.referenceVault.find((x) => x.sig === b.dataset.vedit);
        if (item) openVoiceModal({ mode: 'edit', item });
      }));
      box.querySelectorAll('[data-vtrim]').forEach((b) => (b.onclick = async () => {
        const item = state.referenceVault.find((x) => x.artifactId === b.dataset.vtrim);
        if (!item) return;
        try {
          toast(`正在加载「${item.displayName}」波形...`);
          const res = await fetch(artifactDownloadUrl(item.artifactId), { headers: apiHeaders() });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const dec = await decodeAudioToPeaks(await res.arrayBuffer(), 96);
          openAudioCropper({
            buffer: dec.buffer,
            filename: item.filename,
            maxSec: Math.min(29.5, dec.buffer.duration),
            onConfirm: async (wavFile) => {
              await createStandaloneVoiceEntry({
                file: wavFile,
                name: `${item.displayName}（精选）`,
                tags: item.tags,
                promptText: item.promptText,
                note: item.note,
                coverIdx: item.coverIdx,
                pinned: item.pinned,
              });
              toast(`已裁剪并另存为「${item.displayName}（精选）」`);
              renderStage();
            },
          });
        } catch (err) {
          toast(`打开裁剪器失败：${err.message}`);
        }
      }));
      box.querySelectorAll('[data-vdel]').forEach((b) => (b.onclick = () => {
        const item = state.referenceVault.find((x) => x.sig === b.dataset.vdel);
        if (!item) return;
        openStudioConfirm({
          title: item.standalone ? '彻底删除音色' : '从音色库移除',
          message: item.standalone
            ? `确定要删除音色「${item.displayName}」及其音频文件吗？`
            : `确定要从音色库移除「${item.displayName}」吗？`,
          detail: item.standalone
            ? '此操作会同时删除本地独立音色记录与对应 WAV 文件，无法撤销。'
            : '原工程内的音频文件不会被删除，随时可在右上角「恢复已移除」一键找回。',
          confirmLabel: item.standalone ? '彻底删除' : '确认移除',
          danger: true,
          onConfirm: () => deleteVoiceEntry(item),
        });
      }));

      box.querySelectorAll('[data-vplay]').forEach((b) => (b.onclick = () => {
        const item = state.referenceVault.find((x) => x.artifactId === b.dataset.vplay);
        if (item) toggleVaultPreview(item);
      }));
      box.querySelectorAll('[data-vuse]').forEach((b) => (b.onclick = async () => {
        const item = state.referenceVault.find((x) => x.artifactId === b.dataset.vuse);
        if (!item) return;
        state.page = 'workbench';
        state.step = 3;
        syncRail();
        renderStage();
        await reuseVaultReferenceInCurrentProject(item);
      }));
      box.querySelectorAll('[data-vtts]').forEach((b) => (b.onclick = async () => {
        const item = state.referenceVault.find((x) => x.artifactId === b.dataset.vtts);
        if (!item) return;
        state.page = 'tts';
        syncRail();
        renderStage();
        await reuseVaultReferenceInTts(item);
      }));
      box.querySelectorAll('[data-vrt]').forEach((b) => (b.onclick = () => {
        state.realtime.referenceArtifactId = b.dataset.vrt;
        state.page = 'realtime';
        syncRail();
        renderStage();
        toast('已选为实时变声目标音色');
      }));
    };

    document.getElementById('vSearchInput').oninput = (e) => {
      state.vaultQuery = e.target.value;
      renderCards();
    };
    root.querySelectorAll('[data-vf]').forEach((b) => (b.onclick = () => {
      state.vaultFilter = b.dataset.vf;
      root.querySelectorAll('[data-vf]').forEach((x) => x.classList.toggle('active', x.dataset.vf === state.vaultFilter));
      renderCards();
    }));
    document.getElementById('vSortSel').onchange = (e) => {
      state.vaultSort = e.target.value;
      renderCards();
    };
    document.getElementById('vRefresh').onclick = async () => {
      await refreshProjectList();
      await loadReferenceVault();
      renderStage();
      toast(`已汇总 ${state.referenceVault.length} 个参考音色`);
    };
    document.getElementById('vCreateNew').onclick = () => openVoiceModal({ mode: 'create' });
    const restoreBtn = document.getElementById('vRestoreHidden');
    if (restoreBtn) {
      restoreBtn.onclick = async () => {
        writeHiddenVoiceSet(new Set());
        await loadReferenceVault();
        renderStage();
        toast('已恢复全部隐藏的音色');
      };
    }

    renderCards();
  }

  function renderModels(root) {
    wbMounted = false;
    root.innerHTML = `
      <div class="scroll-page">
        <div class="page-container">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
            <div>
              <h1 style="margin:0;font-size:18px;font-weight:600">模型管理（实时来自 /api/v1/models）</h1>
              <p style="margin:3px 0 0;font-size:12.5px;color:var(--text-2)">自动扫描本地 models/downloads 目录下已就绪的 UVR5、Seed-VC 与 CosyVoice 权重文件</p>
            </div>
            <button class="btn" id="mReload" type="button">${ICONS.refresh} 重新扫描</button>
          </div>
          ${
            state.models.length === 0
              ? `<div class="surface" style="padding:20px;color:var(--text-2)">未检测到后端模型列表。</div>`
              : `<div class="data-list">
                  ${state.models
                    .map(
                      (m) => `
                    <div class="data-row" style="grid-template-columns:minmax(0,1.6fr) 170px 120px">
                      <div>
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                          <span class="chip mono">${m.engine.toUpperCase()}</span>
                          <span style="font-size:13.5px;font-weight:500">${m.name}</span>
                          <span class="mono" style="font-size:11px;color:var(--text-3)">ID: ${m.id}</span>
                        </div>
                        <div class="mono" style="font-size:11px;color:var(--text-2);margin-top:5px">文件：${(m.files || []).join(' + ')}</div>
                      </div>
                      <div class="mono" style="font-size:11px;color:var(--text-2);display:flex;flex-direction:column;gap:4px">
                        <span>体积 ${(m.size_bytes / 1024 / 1024).toFixed(1)} MB</span>
                        <span>采样率 ${(m.sample_rate / 1000).toFixed(1)} kHz</span>
                      </div>
                      <div style="display:flex;justify-content:flex-end"><span class="chip" style="color:var(--green)">● 已就绪</span></div>
                    </div>`
                    )
                    .join('')}
                </div>`
          }
        </div>
      </div>
    `;
    document.getElementById('mReload').onclick = () => syncBackend(false);
  }

  function renderHistory(root) {
    wbMounted = false;
    const items = state.history.filter((p) => {
      const q = state.historyQuery.trim().toLowerCase();
      return (!q || p.name.toLowerCase().includes(q)) && (state.historyStatus === 'all' || p.status === state.historyStatus);
    });

    root.innerHTML = `
      <div class="scroll-page">
        <div class="page-container">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
            <div>
              <h1 style="margin:0;font-size:18px;font-weight:600">任务历史（本地 SQLite）</h1>
              <p style="margin:3px 0 0;font-size:12.5px;color:var(--text-2)">共 ${state.history.length} 个项目记录，刷新页面会自动恢复上次打开的项目</p>
            </div>
            <div style="display:flex;gap:8px">
              <input id="hQuery" class="field-input" style="width:190px" placeholder="搜索项目名称..." value="${state.historyQuery}" />
              <select id="hStat" class="field-select" style="width:110px">
                <option value="all" ${state.historyStatus === 'all' ? 'selected' : ''}>全部状态</option>
                <option value="draft" ${state.historyStatus === 'draft' ? 'selected' : ''}>草稿</option>
                <option value="separated" ${state.historyStatus === 'separated' ? 'selected' : ''}>已分离</option>
                <option value="converted" ${state.historyStatus === 'converted' ? 'selected' : ''}>已变声</option>
                <option value="mixed" ${state.historyStatus === 'mixed' ? 'selected' : ''}>已混音</option>
              </select>
              <button class="btn" id="hReload" type="button">${ICONS.refresh}</button>
            </div>
          </div>

          ${
            items.length === 0
              ? `<div class="surface" style="padding:24px;text-align:center;color:var(--text-2)">暂无历史项目。</div>`
              : `<div class="data-list">
                  ${items
                    .map((p) => {
                      const dot = p.status === 'mixed' || p.status === 'completed' ? 'green' : p.status === 'failed' ? 'red' : 'blue';
                      const created = p.created_at ? new Date(p.created_at).toLocaleString('zh-CN') : '';
                      const isCurrent = p.id === state.projectId;
                      const modeTag = p.mode === 'text_dubbing' ? '文本配音' : p.mode === 'realtime_conversion' ? '实时变声' : '歌曲变声';
                      return `
                      <div class="data-row" style="grid-template-columns:minmax(0,1.6fr) 150px 160px">
                        <div style="min-width:0">
                          <div style="display:flex;align-items:center;gap:8px">
                            <span style="font-size:13.5px;font-weight:500">${p.name}</span>
                            <span class="chip">${modeTag}</span>
                            ${isCurrent ? '<span class="chip" style="color:var(--tungsten)">当前打开</span>' : `<span class="chip mono">${p.id.slice(0, 8)}</span>`}
                          </div>
                          <div class="mono" style="font-size:11px;color:var(--text-3);margin-top:3px">创建于 ${created}</div>
                        </div>
                        <div style="font-size:12px;color:var(--text-1);display:flex;align-items:center;gap:6px">
                          <span class="status-dot ${dot}"></span>${STATUS_CN[p.status] || p.status}
                        </div>
                        <div style="display:flex;justify-content:flex-end;gap:6px">
                          <button class="btn ${isCurrent ? 'btn-primary' : ''}" data-hopen="${p.id}" type="button">打开</button>
                          <button class="btn btn-ghost" data-hdel="${p.id}" type="button" title="删除项目">${ICONS.trash}</button>
                        </div>
                      </div>`;
                    })
                    .join('')}
                </div>`
          }
        </div>
      </div>
    `;

    document.getElementById('hQuery').oninput = (e) => { state.historyQuery = e.target.value; renderStage(); };
    document.getElementById('hStat').onchange = (e) => { state.historyStatus = e.target.value; renderStage(); };
    document.getElementById('hReload').onclick = () => syncBackend(false);
    root.querySelectorAll('[data-hopen]').forEach((b) => (b.onclick = () => {
      const p = state.history.find((x) => x.id === b.dataset.hopen);
      if (!p) return;
      if (p.mode === 'text_dubbing') openTtsProjectFromBackend(p);
      else openProjectFromBackend(p);
    }));
    root.querySelectorAll('[data-hdel]').forEach((b) => (b.onclick = () => {
      const id = b.dataset.hdel;
      const p = state.history.find((x) => x.id === id);
      openStudioConfirm({
        title: '删除历史项目',
        message: `确定删除项目「${p?.name || id.slice(0, 8)}」吗？`,
        detail: '将同时清理该项目下的本地音频产物与历史记录，无法撤销。',
        confirmLabel: '确认删除',
        danger: true,
        onConfirm: async () => {
          try {
            await apiFetch(`/api/v1/projects/${id}`, { method: 'DELETE' });
            if (state.projectId === id) resetProject();
            await refreshProjectList();
            renderStage();
            toast('已删除项目');
          } catch (err) { toast(`删除失败：${err.message}`); }
        },
      });
    }));
  }

  function renderSettings(root) {
    wbMounted = false;
    root.innerHTML = `
      <div class="scroll-page">
        <div class="page-container" style="max-width:860px">
          <div>
            <h1 style="margin:0;font-size:18px;font-weight:600">系统设置</h1>
            <p style="margin:3px 0 0;font-size:12.5px;color:var(--text-2)">纯个人工具，无账号体系；支持桌面本地与个人自建云端节点自由切换</p>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <button id="sModeD" type="button" class="voice-pick ${state.mode === 'desktop' ? 'selected' : ''}" style="flex-direction:column;align-items:flex-start;padding:14px">
              <div style="font-size:13.5px;font-weight:600">桌面端（本地显卡）</div>
              <div style="font-size:12px;color:var(--text-2);margin-top:4px">连接本机 127.0.0.1:8000，支持实时麦克风变声与本地存储</div>
            </button>
            <button id="sModeC" type="button" class="voice-pick ${state.mode === 'cloud' ? 'selected' : ''}" style="flex-direction:column;align-items:flex-start;padding:14px">
              <div style="font-size:13.5px;font-weight:600">云端（个人远程节点）</div>
              <div style="font-size:12px;color:var(--text-2);margin-top:4px">连接个人部署的远程 GPU 服务器，免账号登录</div>
            </button>
          </div>
          ${
            state.mode === 'desktop'
              ? `<div class="surface" style="padding:18px;display:flex;flex-direction:column;gap:12px">
                   <div style="font-size:13.5px;font-weight:600">桌面端本地连接</div>
                   <label style="font-size:12px;color:var(--text-2)">本地接口地址<input id="sDeskUrl" class="field-input mono" style="margin-top:5px" value="${state.apiUrlDesktop}" /></label>
                   <label style="font-size:12px;color:var(--text-2)">运行时存储根目录<input class="field-input mono" style="margin-top:5px" value="${state.system.storageRoot}" readonly /></label>
                   <div style="display:flex;justify-content:flex-end"><button id="sProbe" class="btn btn-primary" type="button">探测本地服务</button></div>
                 </div>`
              : `<div class="surface" style="padding:18px;display:flex;flex-direction:column;gap:12px">
                   <div style="font-size:13.5px;font-weight:600">个人云端节点连接</div>
                   <label style="font-size:12px;color:var(--text-2)">云端服务地址<input id="sCloudUrl" class="field-input mono" style="margin-top:5px" value="${state.apiUrlCloud}" /></label>
                   <label style="font-size:12px;color:var(--text-2)">访问密钥（选填）<input id="sCloudKey" type="password" class="field-input mono" style="margin-top:5px" placeholder="未设置" value="${state.cloudAccessKey}" /></label>
                   <div style="display:flex;justify-content:flex-end"><button id="sProbeCloud" class="btn btn-primary" type="button">测试云端连通性</button></div>
                 </div>`
          }
        </div>
      </div>
    `;
    document.getElementById('sModeD').onclick = () => switchMode('desktop');
    document.getElementById('sModeC').onclick = () => switchMode('cloud');
    const sdu = document.getElementById('sDeskUrl');
    if (sdu) sdu.oninput = (e) => (state.apiUrlDesktop = e.target.value);
    const sp = document.getElementById('sProbe');
    if (sp) sp.onclick = () => syncBackend(false);
    const scu = document.getElementById('sCloudUrl');
    if (scu) scu.oninput = (e) => (state.apiUrlCloud = e.target.value);
    const sck = document.getElementById('sCloudKey');
    if (sck) sck.oninput = (e) => (state.cloudAccessKey = e.target.value);
    const spc = document.getElementById('sProbeCloud');
    if (spc) spc.onclick = () => syncBackend(false);
  }

  function syncRail() {
    document.querySelectorAll('#railNav .rail-item').forEach((b) => b.classList.toggle('active', b.dataset.page === state.page));
    const shell = document.getElementById('studioShell');
    if (shell) shell.classList.toggle('hide-player-dock', state.page !== 'workbench' && !state.playing);
    const pageLabels = {
      workbench: '歌曲工作台',
      realtime: '实时变声',
      tts: '文本配音',
      voices: '音色库',
      models: '模型管理',
      history: '任务历史',
      settings: '系统设置',
    };
    const topLbl = document.getElementById('topPageLabel');
    if (topLbl) topLbl.textContent = pageLabels[state.page] || '工作台';
  }

  function switchMode(next) {
    state.mode = next;
    renderChrome();
    syncBackend(false);
  }

  function renderStage() {
    const stage = document.getElementById('stage');
    if (state.page === 'workbench') {
      renderWorkbenchAll();
    } else if (state.page === 'realtime') {
      renderRealtime(stage);
    } else if (state.page === 'tts') {
      renderTts(stage);
    } else if (state.page === 'voices') {
      renderVoices(stage);
    } else if (state.page === 'models') {
      renderModels(stage);
    } else if (state.page === 'history') {
      renderHistory(stage);
    } else {
      renderSettings(stage);
    }
  }

  // =========================================================================
  // Global Bindings & Keyboard Shortcuts
  // =========================================================================
  document.getElementById('btnPlayPause').onclick = togglePlayback;
  document.getElementById('btnStop').onclick = () => { stopPlayback(); state.playProgress = 0; drawTimelineCanvases(); updateTransportUI(); };
  document.getElementById('btnRewind').onclick = () => { state.playProgress = 0; drawTimelineCanvases(); updateTransportUI(); };
  document.getElementById('btnLoop').onclick = () => {
    state.loopEnabled = !state.loopEnabled;
    updateTransportUI();
    toast(state.loopEnabled ? '已开启循环播放' : '已关闭循环播放');
  };

  const playerScrub = document.getElementById('playerScrub');
  if (playerScrub) {
    playerScrub.onpointerdown = () => { isScrubbing = true; };
    playerScrub.oninput = (e) => {
      const dur = state.sourceMeta.durationSec || 0;
      if (!dur) return;
      state.playProgress = Number(e.target.value) / 1000;
      const curEl = document.getElementById('playerCurTime');
      if (curEl) curEl.textContent = fmtTime(state.playProgress * dur, true);
      drawTimelineCanvases();
    };
    const commitScrub = () => {
      if (!isScrubbing) return;
      isScrubbing = false;
      if (state.playing) { stopPlayback(); togglePlayback(); }
      else updateTransportUI();
    };
    playerScrub.onchange = commitScrub;
    playerScrub.onpointerup = commitScrub;
  }

  const masterVolSlider = document.getElementById('masterVolSlider');
  if (masterVolSlider) {
    masterVolSlider.oninput = (e) => {
      const pct = Number(e.target.value);
      state.masterVolume = pct / 100;
      const vt = document.getElementById('masterVolText');
      if (vt) vt.textContent = `${pct}%`;
      if (masterGainNode && audioCtx) masterGainNode.gain.setTargetAtTime(state.masterVolume, audioCtx.currentTime, 0.02);
    };
  }

  document.getElementById('btnModeDesktop').onclick = () => switchMode('desktop');
  document.getElementById('btnModeCloud').onclick = () => switchMode('cloud');
  document.getElementById('nodeStatusBtn').onclick = () => syncBackend(false);

  document.querySelectorAll('#railNav .rail-item').forEach((b) => {
    b.onclick = async () => {
      const prevPage = state.page;
      state.page = b.dataset.page;
      if (prevPage === 'realtime' && state.page !== 'realtime') stopMicLevelProbe(true);
      syncRail();
      if (state.page === 'realtime') {
        await refreshMicDevices();
        renderStage();
        tryAutoProbeMicOnRealtimePage();
        return;
      }
      if (state.page === 'history' || state.page === 'models' || state.page === 'voices') {
        renderStage();
        await syncBackend(true);
      } else {
        renderStage();
      }
    };
  });

  window.addEventListener('resize', () => {
    drawTimelineCanvases();
    drawTtsTakeWave();
    drawTtsRefMiniWave();
    drawCropperCanvas();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(telemetryTimer);
    else scheduleTelemetryPoll();
  });
  window.addEventListener('beforeunload', (e) => {
    if (state.busyAction || state.realtime.status === 'running') {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (cropSession) { closeAudioCropper(); return; }
      if (document.getElementById('voiceModalBackdrop')) { closeVoiceModal(); return; }
    }
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlayback(); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); seekBySeconds(-5); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); seekBySeconds(5); }
    else if (e.key === 'l' || e.key === 'L') {
      state.loopEnabled = !state.loopEnabled;
      updateTransportUI();
      toast(state.loopEnabled ? '已开启循环播放' : '已关闭循环播放');
    } else if (state.page === 'workbench' && state.step === 4 && ['1', '2', '3', '4'].includes(e.key)) {
      const map = { '1': 'source', '2': 'original', '3': 'converted', '4': 'mix_preview' };
      applyMonitoringPreset(map[e.key]);
      syncTrackLaneStates();
    }
  });

  renderChrome();
  renderStage();
  updateTransportUI();
  syncBackend(true, true);
})();
