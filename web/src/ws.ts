import type { ClientMsg, ServerMsg } from '@sm/shared';

const DELAYS = [1000, 2000, 4000, 8000, 16000, 30000];

/** Browser ↔ server socket with auto-reconnect; re-sends the last chart subscription after reconnecting. */
export class ServerSocket {
  private ws: WebSocket | null = null;
  private attempts = 0;
  private lastSubscribe: ClientMsg | null = null;
  private readonly listeners: ((msg: ServerMsg) => void)[] = [];
  private readonly closeListeners: (() => void)[] = [];

  constructor(private readonly url: string) {
    this.connect();
  }

  onMessage(cb: (msg: ServerMsg) => void): void {
    this.listeners.push(cb);
  }

  /** Called when the server connection drops (not Binance). */
  onDisconnect(cb: () => void): void {
    this.closeListeners.push(cb);
  }

  send(msg: ClientMsg): void {
    if (msg.type === 'subscribeChart') this.lastSubscribe = msg;
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private connect(): void {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      if (this.lastSubscribe) ws.send(JSON.stringify(this.lastSubscribe));
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as ServerMsg;
      for (const cb of this.listeners) cb(msg);
    };
    ws.onclose = () => {
      for (const cb of this.closeListeners) cb();
      const delay = DELAYS[Math.min(this.attempts++, DELAYS.length - 1)];
      setTimeout(() => this.connect(), delay);
    };
  }
}
