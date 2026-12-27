import type {
  RealtimeMetricsEvent,
  RealtimeReadyEvent,
  RealtimeStartRequest,
} from '@/types/api';
import { studioApi } from '@/api/client';

export interface RealtimeSessionHandlers {
  onAudio?: (audio: Float32Array) => void;
  onEvent?: (event: RealtimeReadyEvent | RealtimeMetricsEvent | Record<string, unknown>) => void;
  onClose?: () => void;
}

export class SeedVcRealtimeSession {
  private socket: WebSocket | null = null;
  private handlers: RealtimeSessionHandlers = {};
  private ready = false;

  async connect(request: RealtimeStartRequest, handlers: RealtimeSessionHandlers = {}): Promise<RealtimeReadyEvent> {
    this.handlers = handlers;
    const socket = new WebSocket(studioApi.websocketUrl('/api/v1/realtime/seedvc'));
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
        if (event.type === 'ready') {
          this.ready = true;
          settled = true;
          resolve(event as unknown as RealtimeReadyEvent);
        } else if (event.type === 'error' && !settled) {
          settled = true;
          reject(new Error(String(event.message ?? 'Seed-VC 实时会话启动失败')));
        }
      };
      socket.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error('Seed-VC 实时 WebSocket 连接失败'));
        }
      };
      socket.onclose = () => {
        this.ready = false;
        this.socket = null;
        this.handlers.onClose?.();
        if (!settled) {
          settled = true;
          reject(new Error('Seed-VC 实时会话已关闭'));
        }
      };
    });
  }

  sendAudio(audio: Float32Array): void {
    if (!this.socket || !this.ready || this.socket.readyState !== WebSocket.OPEN) return;
    const copy = audio.slice();
    this.socket.send(copy.buffer);
  }

  stop(): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify({ type: 'stop' }));
  }

  close(): void {
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
    this.ready = false;
  }
}
