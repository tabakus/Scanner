import type { UTCTimestamp } from 'lightweight-charts';
import type { Candle } from '@sm/shared';

/** Applies a live bar: replaces the last bar with the same time, appends a newer one, ignores older. */
export function mergeBar(candles: Candle[], bar: Candle): Candle[] {
  const last = candles[candles.length - 1];
  if (!last || bar.time > last.time) return [...candles, bar];
  if (bar.time === last.time) return [...candles.slice(0, -1), bar];
  return candles;
}

export function toChartTime(ms: number): UTCTimestamp {
  return Math.floor(ms / 1000) as UTCTimestamp;
}
