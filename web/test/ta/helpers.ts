import type { Candle } from '@sm/shared';
import type { TaInput } from '../../src/ta/types.ts';

/** Candles whose close follows `closes`; open is the previous close, wicks `wick` beyond the body. */
export function fromCloses(closes: number[], opts: { wick?: number; volume?: number | ((i: number) => number); buy?: number } = {}): Candle[] {
  const wick = opts.wick ?? 0.2;
  return closes.map((c, i) => {
    const o = i ? closes[i - 1]! : c;
    const v = typeof opts.volume === 'function' ? opts.volume(i) : (opts.volume ?? 100);
    return {
      time: i * 60_000, open: o, high: Math.max(o, c) + wick, low: Math.min(o, c) - wick, close: c,
      volume: v, takerBuy: opts.buy === undefined ? v / 2 : v * opts.buy, closed: true,
    };
  });
}

/** A straight line from a to b in n steps (inclusive). */
export function line(a: number, b: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
}

/** Joins legs, dropping each leg's first point (it repeats the previous leg's last). */
export function legs(...parts: number[][]): number[] {
  return parts.flatMap((p, i) => (i ? p.slice(1) : p));
}

export function input(candles: Candle[], higher: Candle[] = candles): TaInput {
  return { candles, higher, derivatives: null };
}
