import { EventEmitter } from 'node:events';
import type { Candle, Timeframe } from '@sm/shared';
import type { BinanceRest } from './binance/rest.ts';
import { klineStream, type BinanceStream, type KlineEvent } from './binance/stream.ts';
import type { CandleStore } from './store/candleStore.ts';
import { bucketOf, DERIVED_FROM, DERIVED_HISTORY, fetchDerived, fold } from './derivedTf.ts';

const HISTORY_LIMIT = 1500;
const DEFAULT_RETRY_MS = 5000;

export interface ChartFeedDeps {
  rest: Pick<BinanceRest, 'fetchKlines'>;
  stream: Pick<BinanceStream, 'subscribe' | 'unsubscribe' | 'on'>;
  store: CandleStore;
  /** Minimum delay between attempts to repair a failed backfill. */
  retryMs?: number;
  now?: () => number;
}

interface FeedEvents {
  bar: [KlineEvent];
  /** History of the pair was repaired; clients should refetch the chart. */
  reset: [symbol: string, tf: Timeframe];
  error: [unknown];
}

/**
 * History + live bars for the pairs that open charts need. Gaps (in the stream or after a reconnect)
 * are backfilled by REST and merged by time; while a backfill runs, live bars for the pair are stored
 * but not emitted, and a `reset` follows so clients reload one consistent history.
 */
export class ChartFeed extends EventEmitter<FeedEvents> {
  private readonly refs = new Map<string, number>();
  private readonly loading = new Map<string, Promise<void>>();
  private readonly backfilling = new Set<string>();
  /** Pairs whose kline stream this feed subscribed (a failed load never did, so it must not unsubscribe). */
  private readonly subscribed = new Set<string>();
  /** Pairs whose last backfill failed: repair from this time, not before `retryAt`. */
  private readonly dirty = new Map<string, { from: number; retryAt: number }>();
  private readonly retryMs: number;
  private readonly now: () => number;
  /** Derived pairs (7m): source bars of the newest bucket, which live source bars extend. */
  private readonly tails = new Map<string, Candle[]>();

  constructor(private readonly deps: ChartFeedDeps) {
    super();
    this.retryMs = deps.retryMs ?? DEFAULT_RETRY_MS;
    this.now = deps.now ?? Date.now;
    deps.stream.on('kline', (e: KlineEvent) => this.onKline(e));
    deps.stream.on('reconnected', () => {
      for (const k of this.refs.keys()) {
        const [symbol, tf] = parseKey(k);
        const last = this.deps.store.last(symbol, tf);
        if (last) void this.backfill(symbol, tf, last.time);
      }
    });
  }

  /** Takes a reference on the pair and returns its candles. Each caller owns its reference. */
  async load(symbol: string, tf: Timeframe): Promise<Candle[]> {
    const k = key(symbol, tf);
    this.refs.set(k, (this.refs.get(k) ?? 0) + 1);
    let pending = this.loading.get(k);
    if (!pending) {
      pending = this.fetchHistory(symbol, tf);
      this.loading.set(k, pending);
      pending.catch(() => {
        if (this.loading.get(k) === pending) this.loading.delete(k);
      });
    }
    try {
      await pending;
    } catch (err) {
      this.release(symbol, tf);
      throw err;
    }
    return [...this.deps.store.get(symbol, tf)];
  }

  /** Current candles of a loaded pair. */
  candles(symbol: string, tf: Timeframe): readonly Candle[] {
    return this.deps.store.get(symbol, tf);
  }

  release(symbol: string, tf: Timeframe): void {
    const k = key(symbol, tf);
    const n = (this.refs.get(k) ?? 0) - 1;
    if (n > 0) {
      this.refs.set(k, n);
      return;
    }
    if (!this.refs.has(k)) return;
    this.refs.delete(k);
    this.loading.delete(k);
    this.dirty.delete(k);
    this.tails.delete(k);
    if (this.subscribed.delete(k)) this.deps.stream.unsubscribe([klineStream(symbol, DERIVED_FROM[tf] ?? tf)]);
  }

  /** Bars from Binance; a derived timeframe is folded from its source and keeps the newest bucket's source bars. */
  private async fetch(symbol: string, tf: Timeframe, opts: { limit: number; startTime?: number }): Promise<Candle[]> {
    if (!DERIVED_FROM[tf]) return this.deps.rest.fetchKlines(symbol, tf, opts);
    const { candles, tail } = await fetchDerived(this.deps.rest, symbol, tf, { ...opts, limit: Math.min(opts.limit, DERIVED_HISTORY) }, this.now());
    this.tails.set(key(symbol, tf), tail);
    return candles;
  }

  private async fetchHistory(symbol: string, tf: Timeframe): Promise<void> {
    const candles = await this.fetch(symbol, tf, { limit: HISTORY_LIMIT });
    this.deps.store.setHistory(symbol, tf, candles);
    const k = key(symbol, tf);
    if (this.refs.has(k) && !this.subscribed.has(k)) {
      this.subscribed.add(k);
      this.deps.stream.subscribe([klineStream(symbol, DERIVED_FROM[tf] ?? tf)]);
    }
  }

  private onKline(e: KlineEvent): void {
    for (const [tf, src] of Object.entries(DERIVED_FROM) as [Timeframe, Timeframe][]) {
      if (src === e.tf && this.refs.has(key(e.symbol, tf))) this.onSourceBar(e, tf);
    }
    this.apply(e);
  }

  /** A live source bar (1m) extends the forming bar of a derived pair (7m). */
  private onSourceBar(e: KlineEvent, tf: Timeframe): void {
    const k = key(e.symbol, tf);
    const bucket = bucketOf(e.candle.time, tf);
    const tail = (this.tails.get(k) ?? []).filter((c) => bucketOf(c.time, tf) === bucket && c.time !== e.candle.time);
    tail.push(e.candle);
    tail.sort((a, b) => a.time - b.time);
    this.tails.set(k, tail);
    this.apply({ symbol: e.symbol, tf, candle: fold(tail, tf) });
  }

  private apply(e: KlineEvent): void {
    const k = key(e.symbol, e.tf);
    if (!this.refs.has(k)) return;
    const prev = this.deps.store.last(e.symbol, e.tf);
    const { gap } = this.deps.store.upsert(e.symbol, e.tf, e.candle);
    if (this.backfilling.has(k)) return;

    const dirty = this.dirty.get(k);
    if (dirty && Date.now() >= dirty.retryAt) {
      void this.backfill(e.symbol, e.tf, dirty.from);
      return;
    }
    if (gap && prev) {
      void this.backfill(e.symbol, e.tf, prev.time);
      return;
    }
    this.emit('bar', e);
  }

  /** Fetches bars from `from` and merges them into the store by time, then resets clients. */
  private async backfill(symbol: string, tf: Timeframe, from: number): Promise<void> {
    const k = key(symbol, tf);
    if (this.backfilling.has(k)) return;
    this.backfilling.add(k);
    try {
      const fetched = await this.fetch(symbol, tf, { startTime: from, limit: HISTORY_LIMIT });
      if (!this.refs.has(k)) return;
      const byTime = new Map(this.deps.store.get(symbol, tf).map((c) => [c.time, c]));
      for (const c of fetched) {
        // A forming bar we already hold from the live stream is newer than the REST snapshot.
        if (!c.closed && byTime.has(c.time)) continue;
        byTime.set(c.time, c);
      }
      this.deps.store.setHistory(symbol, tf, [...byTime.values()].sort((a, b) => a.time - b.time));
      this.dirty.delete(k);
      this.emit('reset', symbol, tf);
    } catch (err) {
      const prev = this.dirty.get(k);
      this.dirty.set(k, { from: Math.min(from, prev?.from ?? from), retryAt: Date.now() + this.retryMs });
      this.emit('error', err);
    } finally {
      this.backfilling.delete(k);
    }
  }
}

const key = (symbol: string, tf: Timeframe) => `${symbol}:${tf}`;
const parseKey = (k: string) => k.split(':') as [string, Timeframe];
