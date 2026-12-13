import { EventEmitter } from 'node:events';

/** One diff event of `<symbol>@depth@100ms` (USD-M futures). */
export interface DepthEvent {
  U: number;
  u: number;
  pu: number;
  b: [string, string][];
  a: [string, string][];
}

export interface DepthSnapshot {
  lastUpdateId: number;
  bids: [string, string][];
  asks: [string, string][];
}

export type Level = [price: number, qty: number];

/**
 * A local order book kept in sync with Binance: a REST snapshot plus the diff stream. Events older than the
 * snapshot are dropped, the first applied one must span `lastUpdateId`, and every later one must chain by `pu`.
 */
export class LocalBook {
  private readonly bids = new Map<number, number>();
  private readonly asks = new Map<number, number>();
  private lastId = 0;
  /** `u` of the last applied event; null until the first event after the snapshot. */
  private prevU: number | null = null;

  snapshot(s: DepthSnapshot): void {
    this.bids.clear();
    this.asks.clear();
    for (const [p, q] of s.bids) this.bids.set(Number(p), Number(q));
    for (const [p, q] of s.asks) this.asks.set(Number(p), Number(q));
    this.lastId = s.lastUpdateId;
    this.prevU = null;
  }

  /** 'gap' means the book is out of sync and needs a new snapshot. */
  apply(e: DepthEvent): 'ok' | 'gap' {
    if (this.prevU === null) {
      if (e.u < this.lastId) return 'ok';
      if (e.U > this.lastId) return 'gap';
    } else if (e.pu !== this.prevU) {
      return 'gap';
    }
    for (const [p, q] of e.b) set(this.bids, Number(p), Number(q));
    for (const [p, q] of e.a) set(this.asks, Number(p), Number(q));
    this.prevU = e.u;
    return 'ok';
  }

  /** The best `n` levels of each side: bids from the highest price, asks from the lowest. */
  top(n: number): { bids: Level[]; asks: Level[] } {
    const side = (m: Map<number, number>, dir: 1 | -1): Level[] =>
      [...m.entries()].sort((x, y) => dir * (x[0] - y[0])).slice(0, n);
    return { bids: side(this.bids, -1), asks: side(this.asks, 1) };
  }
}

function set(m: Map<number, number>, p: number, q: number): void {
  if (q === 0) m.delete(p);
  else m.set(p, q);
}

/** What the feed needs from a websocket connection. */
export interface SocketLike {
  on(event: 'message', cb: (data: unknown) => void): unknown;
  on(event: 'close', cb: () => void): unknown;
  on(event: 'error', cb: (err: unknown) => void): unknown;
  close(): void;
}

export interface BookFeedDeps {
  openSocket(url: string): SocketLike;
  fetchJson<T>(path: string): Promise<T>;
}

export interface BookMsg {
  symbol: string;
  tick: number;
  bids: Level[];
  asks: Level[];
}

export interface TradeRow {
  p: number;
  q: number;
  /** The aggressor bought (taker buy). */
  buy: boolean;
  t: number;
}

const DEPTH_URL = 'wss://fstream.binance.com/public/ws/';
const TRADES_URL = 'wss://fstream.binance.com/market/ws/';
/** Levels per side sent to the browser: the whole REST snapshot depth. */
export const BOOK_LEVELS = 1000;
const FLUSH_MS = 100;
const RECONNECT_MS = 1000;
const TICK_RETRY_MS = 10_000;

interface Sub {
  refs: number;
  book: LocalBook;
  synced: boolean;
  /** Events received while waiting for a snapshot. */
  buffer: DepthEvent[];
  dirty: boolean;
  trades: TradeRow[];
  depth: SocketLike | null;
  tape: SocketLike | null;
  closed: boolean;
}

/**
 * Live order book and trade tape of the coins the browsers look at. One Binance connection pair per coin,
 * shared by its subscribers; `book` and `trades` events go out at most every 100 ms.
 */
export class BookFeed extends EventEmitter {
  private readonly subs = new Map<string, Sub>();
  private ticks: Promise<Map<string, number>> | null = null;
  private lastTickTry = 0;
  private readonly tickOf = new Map<string, number>();
  private readonly timer: ReturnType<typeof setInterval> | null;

  constructor(private readonly deps: BookFeedDeps, opts: { autoFlush?: boolean } = {}) {
    super();
    this.timer = opts.autoFlush === false ? null : setInterval(() => this.flush(), FLUSH_MS);
    this.timer?.unref?.();
  }

  subscribe(symbol: string): void {
    const s = this.subs.get(symbol);
    if (s) {
      s.refs++;
      return;
    }
    const sub: Sub = { refs: 1, book: new LocalBook(), synced: false, buffer: [], dirty: false, trades: [], depth: null, tape: null, closed: false };
    this.subs.set(symbol, sub);
    void this.loadTick(symbol);
    this.connect(symbol, sub);
  }

  unsubscribe(symbol: string): void {
    const s = this.subs.get(symbol);
    if (!s || --s.refs > 0) return;
    s.closed = true;
    this.subs.delete(symbol);
    s.depth?.close();
    s.tape?.close();
  }

  /** Sends what changed since the last flush. */
  flush(): void {
    for (const [symbol, s] of this.subs) {
      // exchangeInfo failed: try again, at most every 10 s.
      if (!this.tickOf.has(symbol) && Date.now() - this.lastTickTry > TICK_RETRY_MS) void this.loadTick(symbol);
      if (s.dirty && s.synced) {
        s.dirty = false;
        const msg: BookMsg = { symbol, tick: this.tickOf.get(symbol) ?? 0, ...s.book.top(BOOK_LEVELS) };
        this.emit('book', msg);
      }
      if (s.trades.length) {
        this.emit('trades', symbol, s.trades);
        s.trades = [];
      }
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    for (const symbol of [...this.subs.keys()]) {
      const s = this.subs.get(symbol)!;
      s.refs = 1;
      this.unsubscribe(symbol);
    }
  }

  private connect(symbol: string, s: Sub): void {
    const name = symbol.toLowerCase();
    s.depth = this.deps.openSocket(`${DEPTH_URL}${name}@depth@100ms`);
    s.depth.on('message', (data) => this.onDepth(symbol, s, parse<DepthEvent>(data)));
    s.depth.on('error', () => {});
    s.depth.on('close', () => this.reconnect(symbol, s));
    s.tape = this.deps.openSocket(`${TRADES_URL}${name}@aggTrade`);
    s.tape.on('message', (data) => {
      const t = parse<{ p: string; q: string; m: boolean; T: number }>(data);
      if (t) s.trades.push({ p: Number(t.p), q: Number(t.q), buy: !t.m, t: t.T });
    });
    s.tape.on('error', () => {});
    s.tape.on('close', () => this.reconnect(symbol, s));
    void this.resync(symbol, s);
  }

  /** A dropped connection: both sockets are reopened and the book is loaded again. */
  private reconnect(symbol: string, s: Sub): void {
    if (s.closed) return;
    s.closed = true;
    s.depth?.close();
    s.tape?.close();
    setTimeout(() => {
      if (this.subs.get(symbol) !== s) return;
      s.closed = false;
      s.synced = false;
      s.buffer = [];
      this.connect(symbol, s);
    }, RECONNECT_MS).unref?.();
  }

  private onDepth(symbol: string, s: Sub, e: DepthEvent | null): void {
    if (!e) return;
    if (!s.synced) {
      s.buffer.push(e);
      return;
    }
    if (s.book.apply(e) === 'gap') void this.resync(symbol, s);
    else s.dirty = true;
  }

  /** Loads a snapshot and replays the events buffered meanwhile. */
  private async resync(symbol: string, s: Sub): Promise<void> {
    s.synced = false;
    let snap: DepthSnapshot;
    try {
      snap = await this.deps.fetchJson<DepthSnapshot>(`/fapi/v1/depth?symbol=${symbol}&limit=1000`);
    } catch {
      if (this.subs.get(symbol) === s && !s.closed) setTimeout(() => void this.resync(symbol, s), RECONNECT_MS).unref?.();
      return;
    }
    if (this.subs.get(symbol) !== s || s.closed) return;
    s.book.snapshot(snap);
    const buffered = s.buffer;
    s.buffer = [];
    for (const e of buffered) {
      if (s.book.apply(e) === 'gap') return void this.resync(symbol, s);
    }
    s.synced = true;
    s.dirty = true;
  }

  private loadTick(symbol: string): Promise<void> {
    this.lastTickTry = Date.now();
    this.ticks ??= this.deps
      .fetchJson<{ symbols: { symbol: string; filters: { filterType: string; tickSize?: string }[] }[] }>('/fapi/v1/exchangeInfo')
      .then((info) => {
        const m = new Map<string, number>();
        for (const s of info.symbols) {
          const f = s.filters.find((x) => x.filterType === 'PRICE_FILTER');
          if (f?.tickSize) m.set(s.symbol, Number(f.tickSize));
        }
        return m;
      })
      .catch(() => {
        this.ticks = null;
        return new Map<string, number>();
      });
    return this.ticks.then((m) => {
      const t = m.get(symbol);
      if (t) this.tickOf.set(symbol, t);
    });
  }
}

function parse<T>(data: unknown): T | null {
  try {
    return JSON.parse(String(data)) as T;
  } catch {
    return null;
  }
}
