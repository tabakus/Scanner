import type { Candle } from '@sm/shared';

/** Volume of candle `i` relative to the mean of the `period` candles before it; 0 when undefined. */
export function rvol(candles: readonly Candle[], i: number, period: number): number {
  if (i < period) return 0;
  let sum = 0;
  for (let j = i - period; j < i; j++) sum += candles[j].volume;
  return sum > 0 ? candles[i].volume / (sum / period) : 0;
}
