import type { ClientMsg, ServerMsg } from '@sm/shared';

const DELAYS = [1000, 2000, 4000, 8000, 16000, 30000];
const OPEN = 1;

/** Browser ↔ server socket with auto-reconnect; re-sends the last chart, grid and order book subscriptions after reconnecting. */
export class ServerSocket {
  private ws: WebSocket | null = null;
  private attempts = 0;
  private everOpened = false;
  private lastSubscribe: ClientMsg | null = null;
  private lastMinis: ClientMsg | null = null;
  private lastBook: ClientMsg | null = null;
  private readonly listeners: ((msg: ServerMsg) => void)[] = [];
  private readonly closeListeners: (() => void)[] = [];
  private readonly reconnectListeners: (() => void)[] = [];

  constructor(
    private readonly url: string,
    private readonly create: (url: string) => WebSocket = (u) => new WebSocket(u),
  ) {
    this.connect();
  }

  onMessage(cb: (msg: ServerMsg) => void): void {
    this.listeners.push(cb);
  }

  /** Called when the server connection drops (not Binance). */
  onDisconnect(cb: () => void): void {
    this.closeListeners.push(cb);
  }

  /** Called when the connection is back after a drop; state may have been missed meanwhile. */
  onReconnect(cb: () => void): void {
    this.reconnectListeners.push(cb);
  }

  send(msg: ClientMsg): void {
    if (msg.type === 'subscribeChart') this.lastSubscribe = msg;
    if (msg.type === 'unsubscribeChart') this.lastSubscribe = null;
    if (msg.type === 'subscribeMinis') this.lastMinis = msg;
    if (msg.type === 'subscribeBook') this.lastBook = msg;
    if (msg.type === 'unsubscribeBook') this.lastBook = null;
    if (this.ws?.readyState === OPEN) this.ws.send(JSON.stringify(msg));
  }

  private connect(): void {
    const ws = this.create(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      if (this.lastSubscribe) ws.send(JSON.stringify(this.lastSubscribe));
      if (this.lastMinis) ws.send(JSON.stringify(this.lastMinis));
      if (this.lastBook) ws.send(JSON.stringify(this.lastBook));
      if (this.everOpened) for (const cb of this.reconnectListeners) cb();
      this.everOpened = true;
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
