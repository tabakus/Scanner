import type { Candle } from '@sm/shared';

/** Wilder's ATR. Same length as input; the first `period - 1` values are NaN. */
export function atr(candles: readonly Candle[], period = 14): number[] {
  const out = new Array<number>(candles.length).fill(NaN);
  let sum = 0;
  let prev = NaN;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const tr = i === 0
      ? c.high - c.low
      : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close));
    if (i < period) {
      sum += tr;
      if (i === period - 1) prev = out[i] = sum / period;
    } else {
      prev = out[i] = (prev * (period - 1) + tr) / period;
    }
  }
  return out;
}
