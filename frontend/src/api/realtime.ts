import type {
  RealtimeHotkeyConfig,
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
  onDroppedBlock?: (totalDropped: number) => void;
}

export interface RealtimeSession {
  connect(
    request: RealtimeStartRequest | RvcRealtimeStartRequest,
    handlers?: RealtimeSessionHandlers,
  ): Promise<RealtimeReadyEvent>;
  sendAudio(audio: Float32Array): void;
  sendCommand(command: Record<string, unknown>): boolean;
  getDroppedBlocks(): number;
  stop(): void;
  close(): void;
}

class WebSocketRealtimeSession implements RealtimeSession {
  private socket: WebSocket | null = null;
  private handlers: RealtimeSessionHandlers = {};
  private ready = false;
  private inFlightAudio = 0;
  private queuedAudio: ArrayBuffer[] = [];
  private droppedBlocks = 0;
  private readonly maxQueuedAudio = 2;

  constructor(private readonly path: string, private readonly label: string) {}

  connect(
    request: RealtimeStartRequest | RvcRealtimeStartRequest,
    handlers: RealtimeSessionHandlers = {},
  ): Promise<RealtimeReadyEvent> {
    this.handlers = handlers;
    this.inFlightAudio = 0;
    this.queuedAudio = [];
    this.droppedBlocks = 0;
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

  sendCommand(command: Record<string, unknown>): boolean {
    if (!this.socket || !this.ready || this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(command));
    return true;
  }

  getDroppedBlocks(): number {
    return this.droppedBlocks;
  }

  sendAudio(audio: Float32Array): void {
    if (!this.socket || !this.ready || this.socket.readyState !== WebSocket.OPEN) return;
    const copy = audio.slice().buffer;
    if (this.inFlightAudio === 0) {
      this.sendAudioBuffer(copy);
      return;
    }
    if (this.queuedAudio.length >= this.maxQueuedAudio) {
      this.queuedAudio.shift();
      this.droppedBlocks += 1;
      this.handlers.onDroppedBlock?.(this.droppedBlocks);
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

export interface RealtimeHotkeyHandlers {
  onReady?: () => void;
  onPtt?: (pressed: boolean) => void;
  onNext?: () => void;
  onError?: (message: string) => void;
  onClose?: () => void;
}

export class RealtimeHotkeyClient {
  private socket: WebSocket | null = null;

  connect(config: RealtimeHotkeyConfig, handlers: RealtimeHotkeyHandlers = {}): void {
    this.close();
    const socket = new WebSocket(studioApi.websocketUrl('/api/v1/realtime/hotkeys'));
    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket) return;
      socket.send(JSON.stringify(config));
    };

    socket.onmessage = (message) => {
      if (this.socket !== socket) return;
      if (typeof message.data !== 'string') return;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(message.data) as Record<string, unknown>;
      } catch {
        return;
      }
      if (event.type === 'ready') {
        handlers.onReady?.();
      } else if (event.type === 'ptt') {
        handlers.onPtt?.(Boolean(event.pressed));
      } else if (event.type === 'next') {
        handlers.onNext?.();
      } else if (event.type === 'error') {
        handlers.onError?.(String(event.message ?? '全局快捷键注册失败'));
      }
    };

    socket.onerror = () => {
      if (this.socket !== socket) return;
      handlers.onError?.('全局快捷键 WebSocket 连接失败');
    };

    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      handlers.onClose?.();
    };
  }

  close(): void {
    if (this.socket) {
      const s = this.socket;
      this.socket = null;
      s.onopen = null;
      s.onmessage = null;
      s.onerror = null;
      s.onclose = null;
      try {
        s.close();
      } catch {
        // Ignore close errors.
      }
    }
  }
}
