import type { Candle } from '@sm/shared';

/** Builds closed candles from [open, high, low, close, volume?] rows; time = i × tfMs. */
export function bars(
  rows: Array<[o: number, h: number, l: number, c: number, v?: number]>,
  tfMs = 60_000,
): Candle[] {
  return rows.map(([open, high, low, close, volume = 1], i) => ({
    time: i * tfMs, open, high, low, close, volume, closed: true,
  }));
}

/** Candles from a list of highs/lows only (open/close at the midpoint). */
export function hl(points: Array<[h: number, l: number]>, tfMs = 60_000): Candle[] {
  return bars(points.map(([h, l]) => [(h + l) / 2, h, l, (h + l) / 2]), tfMs);
}
