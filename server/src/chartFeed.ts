import { EventEmitter } from 'node:events';
import type { Candle, Timeframe } from '@sm/shared';
import type { BinanceRest } from './binance/rest.ts';
import { klineStream, type BinanceStream, type KlineEvent } from './binance/stream.ts';
import type { CandleStore } from './store/candleStore.ts';

const HISTORY_LIMIT = 1500;

export interface ChartFeedDeps {
  rest: Pick<BinanceRest, 'fetchKlines'>;
  stream: Pick<BinanceStream, 'subscribe' | 'unsubscribe' | 'on'>;
  store: CandleStore;
}

/** History + live bars for the pairs that open charts need, with gap backfill. */
export class ChartFeed extends EventEmitter<{ bar: [KlineEvent]; error: [unknown] }> {
  private readonly refs = new Map<string, number>();
  private readonly loading = new Map<string, Promise<void>>();

  constructor(private readonly deps: ChartFeedDeps) {
    super();
    deps.stream.on('kline', (e: KlineEvent) => this.onKline(e));
    deps.stream.on('reconnected', () => {
      for (const k of this.refs.keys()) {
        const [symbol, tf] = parseKey(k);
        this.catchUp(symbol, tf).catch((err) => this.emit('error', err));
      }
    });
  }

  /** Takes a reference on the pair and returns its candles. */
  async load(symbol: string, tf: Timeframe): Promise<Candle[]> {
    const k = key(symbol, tf);
    this.refs.set(k, (this.refs.get(k) ?? 0) + 1);
    let pending = this.loading.get(k);
    if (!pending) {
      pending = this.fetchHistory(symbol, tf);
      this.loading.set(k, pending);
      pending.catch(() => {
        this.loading.delete(k);
        this.release(symbol, tf);
      });
    }
    await pending;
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
    this.deps.stream.unsubscribe([klineStream(symbol, tf)]);
  }

  private async fetchHistory(symbol: string, tf: Timeframe): Promise<void> {
    const candles = await this.deps.rest.fetchKlines(symbol, tf, { limit: HISTORY_LIMIT });
    this.deps.store.setHistory(symbol, tf, candles);
    this.deps.stream.subscribe([klineStream(symbol, tf)]);
  }

  private onKline(e: KlineEvent): void {
    const k = key(e.symbol, e.tf);
    if (!this.refs.has(k)) return;
    const prev = this.deps.store.last(e.symbol, e.tf);
    const { gap } = this.deps.store.upsert(e.symbol, e.tf, e.candle);
    if (gap && prev) {
      this.fillGap(e, prev.time).catch((err) => this.emit('error', err));
      return;
    }
    this.emit('bar', e);
  }

  /** Inserts bars missing between `fromTime` and the live bar, then emits them in order. */
  private async fillGap(live: KlineEvent, fromTime: number): Promise<void> {
    const { symbol, tf } = live;
    const fetched = await this.deps.rest.fetchKlines(symbol, tf, { startTime: fromTime, limit: HISTORY_LIMIT });
    const missing = fetched.filter((c) => c.time > fromTime && c.time < live.candle.time);
    const byTime = new Map(this.deps.store.get(symbol, tf).map((c) => [c.time, c]));
    for (const c of missing) byTime.set(c.time, c);
    this.deps.store.setHistory(symbol, tf, [...byTime.values()].sort((a, b) => a.time - b.time));
    for (const candle of missing) this.emit('bar', { symbol, tf, candle });
    this.emit('bar', live);
  }

  /** After a reconnect: fetch from the last known bar and emit everything since. */
  private async catchUp(symbol: string, tf: Timeframe): Promise<void> {
    const last = this.deps.store.last(symbol, tf);
    if (!last) return;
    const fetched = await this.deps.rest.fetchKlines(symbol, tf, { startTime: last.time, limit: HISTORY_LIMIT });
    for (const candle of fetched) {
      if (candle.time < last.time) continue;
      this.deps.store.upsert(symbol, tf, candle);
      this.emit('bar', { symbol, tf, candle });
    }
  }
}

const key = (symbol: string, tf: Timeframe) => `${symbol}:${tf}`;
const parseKey = (k: string) => k.split(':') as [string, Timeframe];
