import type { Candle, Timeframe } from '@sm/shared';

const BASE_URL = 'https://fapi.binance.com';
/** Above this used weight (of 2400/min) requests wait for the next minute. */
const WEIGHT_SOFT_LIMIT = 1800;
const MINUTE = 60_000;

export class RateLimitError extends Error {
  constructor(readonly retryAt: number) {
    super(`Binance rate limit, retry at ${new Date(retryAt).toISOString()}`);
    this.name = 'RateLimitError';
  }
}

export function klinesWeight(limit: number): number {
  if (limit < 100) return 1;
  if (limit < 500) return 2;
  if (limit <= 1000) return 5;
  return 10;
}

export interface BinanceRestOptions {
  fetch?: typeof fetch;
  now?: () => number;
  baseUrl?: string;
}

/** One row of /fapi/v1/ticker/24hr, numbers parsed. */
export interface Ticker24h {
  symbol: string;
  quoteVolume: number;
  lastPrice: number;
  /** Percent, e.g. 2.5 for +2.5%. */
  priceChangePercent: number;
  highPrice: number;
  lowPrice: number;
  /** Trades over 24 h. */
  count: number;
}

type RawKline =[number, string, string, string, string, string, number, ...unknown[]];

export class BinanceRest {
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly baseUrl: string;
  private weight = 0;
  private weightMinute = 0;
  private pausedTill = 0;

  constructor(opts: BinanceRestOptions = {}) {
    this.fetchFn = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.now = opts.now ?? Date.now;
    this.baseUrl = opts.baseUrl ?? BASE_URL;
  }

  get usedWeight(): number {
    return this.weight;
  }

  get pausedUntil(): number {
    return this.now() < this.pausedTill ? this.pausedTill : 0;
  }

  async fetchKlines(
    symbol: string,
    tf: Timeframe,
    opts: { limit?: number; startTime?: number; endTime?: number } = {},
  ): Promise<Candle[]> {
    const params = new URLSearchParams({ symbol, interval: tf, limit: String(opts.limit ?? 500) });
    if (opts.startTime !== undefined) params.set('startTime', String(opts.startTime));
    if (opts.endTime !== undefined) params.set('endTime', String(opts.endTime));
    const rows = await this.get<RawKline[]>(`/fapi/v1/klines?${params}`);
    const now = this.now();
    return rows.map((k) => ({
      time: k[0],
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
      takerBuy: Number(k[9]),
      closed: k[6] < now,
    }));
  }

  /** USDT-margined perpetual symbols currently trading. */
  async fetchSymbols(): Promise<string[]> {
    const info = await this.get<{
      symbols: { symbol: string; contractType: string; quoteAsset: string; status: string }[];
    }>('/fapi/v1/exchangeInfo');
    return info.symbols
      .filter((s) => s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && s.status === 'TRADING')
      .map((s) => s.symbol);
  }

  /** 24h rolling statistics of every futures symbol (weight 40). */
  async fetchTickers24h(): Promise<Ticker24h[]> {
    const rows = await this.get<{
      symbol: string; quoteVolume: string; lastPrice: string; priceChangePercent: string;
      highPrice: string; lowPrice: string; count: number;
    }[]>('/fapi/v1/ticker/24hr');
    return rows.map((r) => ({
      symbol: r.symbol,
      quoteVolume: Number(r.quoteVolume),
      lastPrice: Number(r.lastPrice),
      priceChangePercent: Number(r.priceChangePercent),
      highPrice: Number(r.highPrice),
      lowPrice: Number(r.lowPrice),
      count: Number(r.count),
    }));
  }

  /** Any public futures GET (path with query), counted against the same weight limit. */
  fetchJson<T = unknown>(path: string): Promise<T> {
    return this.get<T>(path);
  }

  private async get<T>(path: string): Promise<T> {
    const paused = this.pausedUntil;
    if (paused) throw new RateLimitError(paused);
    await this.waitForWeight();

    const res = await this.fetchFn(`${this.baseUrl}${path}`);
    const used = res.headers.get('x-mbx-used-weight-1m');
    if (used !== null) {
      this.weight = Number(used);
      this.weightMinute = Math.floor(this.now() / MINUTE);
    }
    if (res.status === 429 || res.status === 418) {
      const retryAfter = Number(res.headers.get('retry-after') ?? '60');
      this.pausedTill = this.now() + retryAfter * 1000;
      throw new RateLimitError(this.pausedTill);
    }
    if (!res.ok) throw new Error(`Binance ${res.status} for ${path}: ${await res.text()}`);
    return (await res.json()) as T;
  }

  private async waitForWeight(): Promise<void> {
    if (this.weight <= WEIGHT_SOFT_LIMIT) return;
    const now = this.now();
    if (Math.floor(now / MINUTE) === this.weightMinute) {
      const wait = (this.weightMinute + 1) * MINUTE - now;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    this.weight = 0;
  }
}
