import type { Candle } from '@sm/shared';
import { BASKET, breadth, drawdowns, type Breadth } from './nexus.ts';

/** The basket's hourly history is refreshed this often. */
const REFRESH_MS = 5 * 60_000;
const CONCURRENCY = 4;
const HISTORY = 1500;

/**
 * Market background of the NEXUS indicator: drawdowns of the 34 large alts on 1h, folded into breadth by hour.
 * Shared by every chart; a coin missing on the exchange is skipped.
 */
export class MarketBackground {
  private data: Map<number, Breadth> | null = null;
  private at = 0;
  private pending: Promise<Map<number, Breadth>> | null = null;

  constructor(private readonly candles: (symbol: string) => Promise<Candle[]>, private readonly now: () => number = Date.now) {}

  /** Breadth by hour; refetched when older than five minutes. */
  get(): Promise<Map<number, Breadth>> {
    if (this.data && this.now() - this.at < REFRESH_MS) return Promise.resolve(this.data);
    if (!this.pending) {
      this.pending = this.load().finally(() => (this.pending = null));
    }
    return this.pending;
  }

  private async load(): Promise<Map<number, Breadth>> {
    const queue = [...BASKET];
    const dds: Map<number, number>[] = [];
    const worker = async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        try {
          dds.push(drawdowns(await this.candles(s)));
        } catch {
          /* not listed: skipped, as in the original */
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    this.data = breadth(dds);
    this.at = this.now();
    return this.data;
  }
}

export const MARKET_HISTORY = HISTORY;
