import { tfToMs, type Candle, type Timeframe } from '@sm/shared';

const DEFAULT_CAPACITY: Record<Timeframe, number> = {
  '1m': 1440,
  '5m': 500,
  '7m': 500,
  '15m': 500,
  '1h': 500,
  '4h': 500,
  '1d': 500,
  '1w': 500,
};

/** In-memory candle buffers per symbol and timeframe, trimmed to capacity. */
export class CandleStore {
  private readonly capacity: Record<Timeframe, number>;
  private readonly buffers = new Map<string, Candle[]>();

  constructor(capacity: Partial<Record<Timeframe, number>> = {}) {
    this.capacity = { ...DEFAULT_CAPACITY, ...capacity };
  }

  /** Inserts or replaces the bar. `gap` is true when bars were skipped before it. */
  upsert(symbol: string, tf: Timeframe, c: Candle): { gap: boolean } {
    const buf = this.buffer(symbol, tf);
    const last = buf[buf.length - 1];
    if (!last) {
      buf.push(c);
      return { gap: false };
    }
    if (c.time < last.time) return { gap: false };
    if (c.time === last.time) {
      buf[buf.length - 1] = c;
      return { gap: false };
    }
    const gap = c.time > last.time + tfToMs(tf);
    buf.push(c);
    if (buf.length > this.capacity[tf]) buf.splice(0, buf.length - this.capacity[tf]);
    return { gap };
  }

  setHistory(symbol: string, tf: Timeframe, candles: Candle[]): void {
    this.buffers.set(key(symbol, tf), candles.slice(-this.capacity[tf]));
  }

  get(symbol: string, tf: Timeframe): readonly Candle[] {
    return this.buffers.get(key(symbol, tf)) ?? [];
  }

  last(symbol: string, tf: Timeframe): Candle | undefined {
    const buf = this.buffers.get(key(symbol, tf));
    return buf?.[buf.length - 1];
  }

  private buffer(symbol: string, tf: Timeframe): Candle[] {
    let buf = this.buffers.get(key(symbol, tf));
    if (!buf) {
      buf = [];
      this.buffers.set(key(symbol, tf), buf);
    }
    return buf;
  }
}

const key = (symbol: string, tf: Timeframe) => `${symbol}:${tf}`;
