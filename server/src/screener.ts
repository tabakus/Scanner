import { EventEmitter } from 'node:events';
import { aggregate, computeMetrics, scoreUniverse } from '@sm/core';
import { tfToMs, type Candle, type ScreenerRow, type Timeframe } from '@sm/shared';
import type { BinanceRest } from './binance/rest.ts';
import { klineStream, type BinanceStream, type KlineEvent } from './binance/stream.ts';
import { CandleStore } from './store/candleStore.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DEFAULT_MIN_QUOTE_VOLUME = 100_000_000;
/** History per coin: 1m for RVOL/ATR, 5m for squeezes, 15m and 1h for levels and setups, 1d for previous day/week extremes. */
const HISTORY: [Timeframe, number][] = [['1m', 1440], ['5m', 300], ['15m', 300], ['1h', 300], ['1d', 40]];
/** Timeframes kept up to date from the live 1m stream. */
const LIVE_HIGHER: Timeframe[] = ['5m', '15m', '1h'];
/** OI samples older than this are dropped (enough for the 1 h change). */
const OI_KEEP_MS = 65 * MIN;
/** Recompute a little after each minute closes, so the closed 1m bar is in. */
const RECOMPUTE_DELAY = 2000;
/** Retry delay when the first coin selection fails. */
const RETRY_MS = 10_000;

export interface ScreenerDeps {
  rest: Pick<BinanceRest, 'fetchSymbols' | 'fetchTickers24h' | 'fetchKlines' | 'fetchOpenInterest' | 'fetchFunding'>;
  stream: Pick<BinanceStream, 'subscribe' | 'unsubscribe' | 'on'>;
  store?: CandleStore;
  minQuoteVolume?: number;
}

/**
 * The coin list: liquid USDT perpetuals (≥ $100M a day), their history and live 1m bars, open interest
 * and funding, rescored every minute. Emits `update` with rows sorted by score (loading rows last).
 */
export class Screener extends EventEmitter<{ update: [ScreenerRow[]]; error: [unknown] }> {
  private readonly store: CandleStore;
  private readonly minQuoteVolume: number;
  private readonly universe = new Set<string>();
  private tradableSymbols = new Set<string>();
  private readonly ready = new Set<string>();
  private readonly oi = new Map<string, { time: number; value: number }[]>();
  private funding = new Map<string, number>();
  private queue: string[] = [];
  private backfilling = false;
  private readonly oiPolled = new Map<string, number>();
  private oiBusy = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private lastRows: ScreenerRow[] = [];
  private stopped = false;

  constructor(private readonly deps: ScreenerDeps) {
    super();
    this.store = deps.store ?? new CandleStore();
    this.minQuoteVolume = deps.minQuoteVolume ?? DEFAULT_MIN_QUOTE_VOLUME;
    deps.stream.on('kline', (e: KlineEvent) => this.onKline(e));
    // Bars may have been missed while disconnected: refetch every coin.
    deps.stream.on('reconnected', () => {
      for (const s of this.universe) this.requeue(s);
    });
  }

  /** USDT perpetuals currently trading, from the latest exchange info (refreshed hourly). */
  get tradable(): ReadonlySet<string> {
    return this.tradableSymbols;
  }

  get rows(): ScreenerRow[] {
    return this.lastRows;
  }

  candles(symbol: string, tf: Timeframe): readonly Candle[] {
    return this.store.get(symbol, tf);
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.refreshWithRetry();
    void this.pollFunding();
    const sinceMinute = Date.now() % MIN;
    const first = setTimeout(() => {
      this.recompute();
      this.timers.push(setInterval(() => this.recompute(), MIN));
    }, MIN - sinceMinute + RECOMPUTE_DELAY);
    this.timers.push(
      first,
      setInterval(() => void this.refreshUniverse().catch((err) => this.emit('error', err)), HOUR),
      setInterval(() => void this.pollFunding(), MIN),
      setInterval(() => void this.pollOi(), 1000),
    );
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /** First selection: on failure (network, 429) retry every RETRY_MS until it works. */
  private async refreshWithRetry(): Promise<void> {
    try {
      await this.refreshUniverse();
    } catch (err) {
      this.emit('error', err);
      if (!this.stopped) this.timers.push(setTimeout(() => void this.refreshWithRetry(), RETRY_MS));
    }
  }

  /** Re-selects coins by 24h quote volume; subscribes and backfills newcomers, drops the rest. */
  private async refreshUniverse(): Promise<void> {
    const [symbols, tickers] = await Promise.all([this.deps.rest.fetchSymbols(), this.deps.rest.fetchTickers24h()]);
    const tradable = new Set(symbols);
    this.tradableSymbols = tradable;
    const next = new Set(tickers.filter((t) => tradable.has(t.symbol) && t.quoteVolume >= this.minQuoteVolume).map((t) => t.symbol));
    const added = [...next].filter((s) => !this.universe.has(s));
    const removed = [...this.universe].filter((s) => !next.has(s));
    if (removed.length) {
      this.deps.stream.unsubscribe(removed.map((s) => klineStream(s, '1m')));
      for (const s of removed) {
        this.universe.delete(s);
        this.ready.delete(s);
        this.oi.delete(s);
        this.oiPolled.delete(s);
      }
      this.queue = this.queue.filter((s) => next.has(s));
    }
    if (added.length) {
      for (const s of added) this.universe.add(s);
      this.deps.stream.subscribe(added.map((s) => klineStream(s, '1m')));
      this.queue.push(...added);
      void this.runBackfill();
    }
    this.lastRows = this.lastRows.filter((r) => next.has(r.symbol));
    for (const s of added) this.lastRows.push(loadingRow(s));
  }

  /** Fetches the history of queued coins one at a time (the REST client keeps within the weight limit). */
  private async runBackfill(): Promise<void> {
    if (this.backfilling) return;
    this.backfilling = true;
    try {
      while (!this.stopped && this.queue.length) {
        const symbol = this.queue.shift()!;
        try {
          for (const [tf, limit] of HISTORY) {
            const candles = await this.deps.rest.fetchKlines(symbol, tf, { limit });
            if (!this.universe.has(symbol)) break;
            this.store.setHistory(symbol, tf, candles);
          }
          if (this.universe.has(symbol)) this.ready.add(symbol);
        } catch (err) {
          this.emit('error', err);
          if (this.universe.has(symbol)) this.queue.push(symbol);
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    } finally {
      this.backfilling = false;
    }
  }

  private onKline(e: KlineEvent): void {
    if (e.tf !== '1m' || !this.universe.has(e.symbol)) return;
    const { gap } = this.store.upsert(e.symbol, '1m', e.candle);
    if (gap && this.ready.has(e.symbol)) this.requeue(e.symbol);
    const m1 = this.store.get(e.symbol, '1m');
    for (const tf of LIVE_HIGHER) {
      const start = Math.floor(e.candle.time / tfToMs(tf)) * tfToMs(tf);
      const bucket = aggregate(m1.filter((c) => c.time >= start), tfToMs(tf))[0];
      if (bucket) this.store.upsert(e.symbol, tf, bucket);
    }
  }

  /** Each coin's open interest once a minute, spread over the minute (at most ceil(n / 60) requests a second). */
  private async pollOi(): Promise<void> {
    if (this.oiBusy) return;
    const now = Date.now();
    const due = [...this.universe]
      .filter((sym) => now - (this.oiPolled.get(sym) ?? 0) >= MIN)
      .sort((x, y) => (this.oiPolled.get(x) ?? 0) - (this.oiPolled.get(y) ?? 0))
      .slice(0, Math.ceil(this.universe.size / 60));
    if (!due.length) return;
    this.oiBusy = true;
    try {
      for (const symbol of due) {
        this.oiPolled.set(symbol, now);
        try {
          const value = await this.deps.rest.fetchOpenInterest(symbol);
          if (!this.universe.has(symbol)) continue;
          const samples = (this.oi.get(symbol) ?? []).filter((x) => x.time >= Date.now() - OI_KEEP_MS);
          samples.push({ time: Date.now(), value });
          this.oi.set(symbol, samples);
        } catch (err) {
          this.emit('error', err);
        }
      }
    } finally {
      this.oiBusy = false;
    }
  }

  /** Shows the coin as loading and fetches its history again (after a gap or a reconnect). */
  private requeue(symbol: string): void {
    if (!this.universe.has(symbol)) return;
    this.ready.delete(symbol);
    if (!this.queue.includes(symbol)) this.queue.push(symbol);
    void this.runBackfill();
  }

  private async pollFunding(): Promise<void> {
    try {
      this.funding = await this.deps.rest.fetchFunding();
    } catch (err) {
      this.emit('error', err);
    }
  }

  private recompute(): void {
    const rows = [...this.universe].map((symbol) =>
      this.ready.has(symbol)
        ? computeMetrics({
            symbol,
            m1: this.store.get(symbol, '1m'),
            m5: this.store.get(symbol, '5m'),
            m15: this.store.get(symbol, '15m'),
            h1: this.store.get(symbol, '1h'),
            daily: this.store.get(symbol, '1d'),
            oi: this.oi.get(symbol) ?? [],
            funding: this.funding.get(symbol) ?? null,
          })
        : loadingRow(symbol),
    );
    this.lastRows = scoreUniverse(rows).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    this.emit('update', this.lastRows);
  }
}

function loadingRow(symbol: string): ScreenerRow {
  return {
    symbol, status: 'loading', score: null, inPlay: false, price: 0, rvol15: null, chg1h: null, atrPct5m: null,
    oiChg15: null, oiChg1h: null, funding: null, level: null, setups: [],
  };
}
