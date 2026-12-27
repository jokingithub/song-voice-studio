import type {
  RealtimeMetricsEvent,
  RealtimeReadyEvent,
  RealtimeStartRequest,
  RvcRealtimeStartRequest,
} from '@/types/api';
import { studioApi } from '@/api/client';

export interface RealtimeSessionHandlers {
  onAudio?: (audio: Float32Array) => void;
  onEvent?: (event: RealtimeReadyEvent | RealtimeMetricsEvent | Record<string, unknown>) => void;
  onClose?: () => void;
}

export interface RealtimeSession {
  connect(
    request: RealtimeStartRequest | RvcRealtimeStartRequest,
    handlers?: RealtimeSessionHandlers,
  ): Promise<RealtimeReadyEvent>;
  sendAudio(audio: Float32Array): void;
  stop(): void;
  close(): void;
}

class WebSocketRealtimeSession implements RealtimeSession {
  private socket: WebSocket | null = null;
  private handlers: RealtimeSessionHandlers = {};
  private ready = false;
  private inFlightAudio = 0;
  private queuedAudio: ArrayBuffer[] = [];
  private readonly maxQueuedAudio = 2;

  constructor(private readonly path: string, private readonly label: string) {}

  connect(
    request: RealtimeStartRequest | RvcRealtimeStartRequest,
    handlers: RealtimeSessionHandlers = {},
  ): Promise<RealtimeReadyEvent> {
    this.handlers = handlers;
    this.inFlightAudio = 0;
    this.queuedAudio = [];
    const socket = new WebSocket(studioApi.websocketUrl(this.path));
    socket.binaryType = 'arraybuffer';
    this.socket = socket;

    return new Promise<RealtimeReadyEvent>((resolve, reject) => {
      let settled = false;
      socket.onopen = () => socket.send(JSON.stringify(request));
      socket.onmessage = (message) => {
        if (typeof message.data !== 'string') {
          const bytes = message.data instanceof ArrayBuffer ? message.data : undefined;
          if (bytes) this.handlers.onAudio?.(new Float32Array(bytes));
          return;
        }
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(message.data) as Record<string, unknown>;
        } catch {
          return;
        }
        this.handlers.onEvent?.(event);
        if (event.type === 'metrics') {
          this.inFlightAudio = Math.max(0, this.inFlightAudio - 1);
          this.flushAudioQueue();
        }
        if (event.type === 'ready') {
          this.ready = true;
          settled = true;
          resolve(event as unknown as RealtimeReadyEvent);
        } else if (event.type === 'error' && !settled) {
          settled = true;
          reject(new Error(String(event.message ?? this.label + ' 实时会话启动失败')));
        }
      };
      socket.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error(this.label + ' 实时 WebSocket 连接失败'));
        }
      };
      socket.onclose = () => {
        this.ready = false;
        this.socket = null;
        this.handlers.onClose?.();
        if (!settled) {
          settled = true;
          reject(new Error(this.label + ' 实时会话已关闭'));
        }
      };
    });
  }

  sendAudio(audio: Float32Array): void {
    if (!this.socket || !this.ready || this.socket.readyState !== WebSocket.OPEN) return;
    const copy = audio.slice().buffer;
    // The server intentionally processes one frame at a time. Bounding the
    // client-side queue prevents a slow frame from turning into seconds of
    // stale latency. When the queue is full, keep the newest frame so the
    // stream recovers quickly after a transient spike.
    if (this.inFlightAudio === 0) {
      this.sendAudioBuffer(copy);
      return;
    }
    if (this.queuedAudio.length >= this.maxQueuedAudio) {
      this.queuedAudio.shift();
    }
    this.queuedAudio.push(copy);
  }

  private sendAudioBuffer(buffer: ArrayBuffer): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.inFlightAudio += 1;
    this.socket.send(buffer);
  }

  private flushAudioQueue(): void {
    if (this.inFlightAudio > 0 || this.queuedAudio.length === 0) return;
    const next = this.queuedAudio.shift();
    if (next) this.sendAudioBuffer(next);
  }

  stop(): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.queuedAudio = [];
    this.socket.send(JSON.stringify({ type: 'stop' }));
  }

  close(): void {
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
    this.ready = false;
    this.inFlightAudio = 0;
    this.queuedAudio = [];
  }
}

export class SeedVcRealtimeSession extends WebSocketRealtimeSession {
  constructor() {
    super('/api/v1/realtime/seedvc', 'Seed-VC');
  }
}

export class RvcRealtimeSession extends WebSocketRealtimeSession {
  constructor() {
    super('/api/v1/realtime/rvc', 'RVC');
  }
}
