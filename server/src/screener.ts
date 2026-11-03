import { EventEmitter } from 'node:events';
import { aggregate, computeMetrics, scoreUniverse } from '@sm/core';
import { tfToMs, type Candle, type ScreenerRow, type Timeframe } from '@sm/shared';
import type { BinanceRest } from './binance/rest.ts';
import { klineStream, type BinanceStream, type KlineEvent } from './binance/stream.ts';
import { CandleStore } from './store/candleStore.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DEFAULT_MIN_QUOTE_VOLUME = 100_000_000;
/** History per coin: 1m for RVOL/ATR, 15m and 1h for levels and setups, 1d for previous day/week extremes. */
const HISTORY: [Timeframe, number][] = [['1m', 1440], ['15m', 300], ['1h', 300], ['1d', 40]];
/** Timeframes kept up to date from the live 1m stream. */
const LIVE_HIGHER: Timeframe[] = ['15m', '1h'];
const OI_SAMPLES = 70;
/** Recompute a little after each minute closes, so the closed 1m bar is in. */
const RECOMPUTE_DELAY = 2000;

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
  private readonly ready = new Set<string>();
  private readonly oi = new Map<string, { time: number; value: number }[]>();
  private funding = new Map<string, number>();
  private queue: string[] = [];
  private backfilling = false;
  private oiCursor = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private lastRows: ScreenerRow[] = [];
  private stopped = false;

  constructor(private readonly deps: ScreenerDeps) {
    super();
    this.store = deps.store ?? new CandleStore();
    this.minQuoteVolume = deps.minQuoteVolume ?? DEFAULT_MIN_QUOTE_VOLUME;
    deps.stream.on('kline', (e: KlineEvent) => this.onKline(e));
  }

  get rows(): ScreenerRow[] {
    return this.lastRows;
  }

  candles(symbol: string, tf: Timeframe): readonly Candle[] {
    return this.store.get(symbol, tf);
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.refreshUniverse();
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

  /** Re-selects coins by 24h quote volume; subscribes and backfills newcomers, drops the rest. */
  private async refreshUniverse(): Promise<void> {
    const [symbols, tickers] = await Promise.all([this.deps.rest.fetchSymbols(), this.deps.rest.fetchTickers24h()]);
    const tradable = new Set(symbols);
    const next = new Set(tickers.filter((t) => tradable.has(t.symbol) && t.quoteVolume >= this.minQuoteVolume).map((t) => t.symbol));
    const added = [...next].filter((s) => !this.universe.has(s));
    const removed = [...this.universe].filter((s) => !next.has(s));
    if (removed.length) {
      this.deps.stream.unsubscribe(removed.map((s) => klineStream(s, '1m')));
      for (const s of removed) {
        this.universe.delete(s);
        this.ready.delete(s);
        this.oi.delete(s);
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
    this.store.upsert(e.symbol, '1m', e.candle);
    const m1 = this.store.get(e.symbol, '1m');
    for (const tf of LIVE_HIGHER) {
      const start = Math.floor(e.candle.time / tfToMs(tf)) * tfToMs(tf);
      const bucket = aggregate(m1.filter((c) => c.time >= start), tfToMs(tf))[0];
      if (bucket) this.store.upsert(e.symbol, tf, bucket);
    }
  }

  /** Open interest of ~1/60 of the coins per second, so each coin is sampled once a minute. */
  private async pollOi(): Promise<void> {
    const symbols = [...this.universe];
    if (!symbols.length) return;
    const perTick = Math.ceil(symbols.length / 60);
    for (let k = 0; k < perTick; k++) {
      const symbol = symbols[this.oiCursor++ % symbols.length];
      try {
        const value = await this.deps.rest.fetchOpenInterest(symbol);
        const samples = this.oi.get(symbol) ?? [];
        samples.push({ time: Date.now(), value });
        if (samples.length > OI_SAMPLES) samples.splice(0, samples.length - OI_SAMPLES);
        this.oi.set(symbol, samples);
      } catch (err) {
        this.emit('error', err);
      }
    }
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
