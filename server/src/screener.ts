import { EventEmitter } from 'node:events';
import type { ScreenerRow } from '@sm/shared';
import type { BinanceRest, Ticker24h } from './binance/rest.ts';

const HOUR = 3_600_000;
/** The browser filters by turnover itself (field in the grid bar), so by default the server sends every tradable coin. */
const DEFAULT_MIN_QUOTE_VOLUME = 0;
/** How often the 24h statistics are refreshed (ticker/24hr costs 40 weight: 240 a minute). */
const POLL_MS = 10_000;
/** Retry delay when the first request fails. */
const RETRY_MS = 10_000;

export interface ScreenerDeps {
  rest: Pick<BinanceRest, 'fetchSymbols' | 'fetchTickers24h'>;
  minQuoteVolume?: number;
  pollMs?: number;
}

/** Rows of the coin list: tradable USDT perpetuals with 24h turnover ≥ `minQuoteVolume`, by turnover. */
export function buildRows(tickers: readonly Ticker24h[], tradable: ReadonlySet<string>, minQuoteVolume: number): ScreenerRow[] {
  return tickers
    .filter((t) => tradable.has(t.symbol) && t.quoteVolume >= minQuoteVolume)
    .map((t) => ({
      symbol: t.symbol,
      price: t.lastPrice,
      quoteVolume: t.quoteVolume,
      changePct: t.priceChangePercent,
      volatilityPct: t.lowPrice > 0 ? ((t.highPrice - t.lowPrice) / t.lowPrice) * 100 : 0,
      trades: t.count,
    }))
    .sort((a, b) => b.quoteVolume - a.quoteVolume);
}

/**
 * The coin list from Binance 24h rolling statistics, refreshed every 10 s; tradable symbols from
 * exchange info, refreshed hourly. Emits `update` with the rows.
 */
export class Screener extends EventEmitter<{ update: [ScreenerRow[]]; error: [unknown] }> {
  private readonly minQuoteVolume: number;
  private readonly pollMs: number;
  private tradableSymbols = new Set<string>();
  private symbolsAt = 0;
  private lastRows: ScreenerRow[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(private readonly deps: ScreenerDeps) {
    super();
    this.minQuoteVolume = deps.minQuoteVolume ?? DEFAULT_MIN_QUOTE_VOLUME;
    this.pollMs = deps.pollMs ?? POLL_MS;
  }

  /** USDT perpetuals currently trading, from the latest exchange info. */
  get tradable(): ReadonlySet<string> {
    return this.tradableSymbols;
  }

  get rows(): ScreenerRow[] {
    return this.lastRows;
  }

  /** Resolves after the first successful refresh (retrying every RETRY_MS until then). */
  async start(): Promise<void> {
    this.stopped = false;
    for (;;) {
      try {
        await this.refresh();
        break;
      } catch (err) {
        this.emit('error', err);
        if (this.stopped) return;
        await new Promise((r) => setTimeout(r, RETRY_MS));
        if (this.stopped) return;
      }
    }
    this.schedule();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (this.stopped) return;
    this.timer = setTimeout(async () => {
      try {
        await this.refresh();
      } catch (err) {
        this.emit('error', err);
      }
      this.schedule();
    }, this.pollMs);
  }

  private async refresh(): Promise<void> {
    if (!this.tradableSymbols.size || Date.now() - this.symbolsAt >= HOUR) {
      this.tradableSymbols = new Set(await this.deps.rest.fetchSymbols());
      this.symbolsAt = Date.now();
    }
    const tickers = await this.deps.rest.fetchTickers24h();
    this.lastRows = buildRows(tickers, this.tradableSymbols, this.minQuoteVolume);
    this.emit('update', this.lastRows);
  }
}
