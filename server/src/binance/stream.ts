import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { isTimeframe, type Candle, type Timeframe } from '@sm/shared';

/** Market data (kline) streams; the legacy `/stream` path accepts SUBSCRIBE but no longer delivers klines. */
const STREAM_URL = 'wss://fstream.binance.com/market/stream';
const RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 16000, 30000];
/** Binance drops connections at 24h; reconnect before that. */
const PLANNED_RECONNECT_MS = 23 * 3600_000;
/** Binance accepts at most 10 incoming messages per second per connection. */
const SEND_INTERVAL_MS = 200;
const MAX_PARAMS_PER_MESSAGE = 200;
const FAILURES_BEFORE_DOWN = 3;

export interface KlineEvent {
  symbol: string;
  tf: Timeframe;
  candle: Candle;
}

export interface WebSocketLike {
  send(data: string): void;
  close(): void;
  on(event: 'open' | 'close', cb: () => void): unknown;
  on(event: 'message', cb: (data: unknown) => void): unknown;
  on(event: 'error', cb: (err: unknown) => void): unknown;
}

export interface BinanceStreamOptions {
  url?: string;
  createSocket?: (url: string) => WebSocketLike;
}

export function klineStream(symbol: string, tf: Timeframe): string {
  return `${symbol.toLowerCase()}@kline_${tf}`;
}

interface StreamEvents {
  kline: [KlineEvent];
  open: [];
  reconnected: [];
  down: [];
  close: [];
}

/** One multiplexed Binance WS connection with resubscribe and backoff reconnect. */
export class BinanceStream extends EventEmitter<StreamEvents> {
  private readonly url: string;
  private readonly createSocket: (url: string) => WebSocketLike;
  /** Stream name → number of subscribers; SUBSCRIBE/UNSUBSCRIBE go out only on 0 ↔ 1. */
  private readonly streams = new Map<string, number>();
  private pendingSub: string[] = [];
  private pendingUnsub: string[] = [];
  private socket: WebSocketLike | null = null;
  private isOpen = false;
  private everOpened = false;
  private failures = 0;
  private stopped = true;
  private plannedClose = false;
  private nextId = 1;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private plannedTimer: ReturnType<typeof setTimeout> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: BinanceStreamOptions = {}) {
    super();
    this.url = opts.url ?? STREAM_URL;
    this.createSocket = opts.createSocket ?? ((url) => new WebSocket(url) as unknown as WebSocketLike);
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    for (const t of [this.reconnectTimer, this.plannedTimer, this.flushTimer]) if (t) clearTimeout(t);
    this.reconnectTimer = this.plannedTimer = this.flushTimer = null;
    this.socket?.close();
    this.socket = null;
  }

  subscribe(streams: string[]): void {
    for (const s of streams) {
      const n = this.streams.get(s) ?? 0;
      this.streams.set(s, n + 1);
      if (n > 0) continue;
      this.pendingUnsub = this.pendingUnsub.filter((x) => x !== s);
      this.pendingSub.push(s);
    }
    this.scheduleFlush();
  }

  unsubscribe(streams: string[]): void {
    for (const s of streams) {
      const n = this.streams.get(s) ?? 0;
      if (n === 0) continue;
      if (n > 1) {
        this.streams.set(s, n - 1);
        continue;
      }
      this.streams.delete(s);
      this.pendingSub = this.pendingSub.filter((x) => x !== s);
      this.pendingUnsub.push(s);
    }
    this.scheduleFlush();
  }

  private connect(): void {
    const socket = this.createSocket(this.url);
    this.socket = socket;
    socket.on('open', () => this.handleOpen(socket));
    socket.on('message', (data) => this.handleMessage(data));
    socket.on('close', () => this.handleClose(socket));
    socket.on('error', () => {
      /* 'close' follows and drives the reconnect */
    });
  }

  private handleOpen(socket: WebSocketLike): void {
    if (socket !== this.socket) return;
    this.isOpen = true;
    this.failures = 0;
    this.pendingSub = [];
    this.pendingUnsub = [];
    this.pendingSub.push(...this.streams.keys());
    this.flush();
    this.plannedTimer = setTimeout(() => {
      this.plannedClose = true;
      socket.close();
    }, PLANNED_RECONNECT_MS);
    if (this.everOpened) this.emit('reconnected');
    else this.emit('open');
    this.everOpened = true;
  }

  private handleClose(socket: WebSocketLike): void {
    if (socket !== this.socket) return;
    this.isOpen = false;
    if (this.plannedTimer) clearTimeout(this.plannedTimer);
    this.plannedTimer = null;
    if (this.stopped) return;
    if (this.plannedClose) {
      this.plannedClose = false;
      this.emit('close');
      this.connect();
      return;
    }
    this.failures++;
    // Past the threshold keep reporting 'down', so the status does not fall back to "reconnecting".
    this.emit(this.failures >= FAILURES_BEFORE_DOWN ? 'down' : 'close');
    const delay = RECONNECT_DELAYS[Math.min(this.failures - 1, RECONNECT_DELAYS.length - 1)];
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private handleMessage(data: unknown): void {
    let msg: { data?: { e?: string; s?: string; k?: Record<string, unknown> } };
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    const d = msg.data;
    if (d?.e !== 'kline' || !d.s || !d.k || !isTimeframe(d.k.i)) return;
    const k = d.k;
    this.emit('kline', {
      symbol: d.s,
      tf: k.i as Timeframe,
      candle: {
        time: Number(k.t),
        open: Number(k.o),
        high: Number(k.h),
        low: Number(k.l),
        close: Number(k.c),
        volume: Number(k.v),
        takerBuy: Number(k.V),
        closed: k.x === true,
      },
    });
  }

  private scheduleFlush(): void {
    if (this.flushTimer || !this.isOpen) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flush();
    }, SEND_INTERVAL_MS);
  }

  /** Sends one message and, if more is pending, schedules the next. */
  private flush(): void {
    if (!this.isOpen || !this.socket) return;
    if (this.pendingSub.length) {
      const params = this.pendingSub.splice(0, MAX_PARAMS_PER_MESSAGE);
      this.socket.send(JSON.stringify({ method: 'SUBSCRIBE', params, id: this.nextId++ }));
    } else if (this.pendingUnsub.length) {
      const params = this.pendingUnsub.splice(0, MAX_PARAMS_PER_MESSAGE);
      this.socket.send(JSON.stringify({ method: 'UNSUBSCRIBE', params, id: this.nextId++ }));
    }
    if (this.pendingSub.length || this.pendingUnsub.length) this.scheduleFlush();
  }
}
