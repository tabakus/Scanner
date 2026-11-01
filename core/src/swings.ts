import type { Candle, Scope, SwingPoint } from '@sm/shared';

export type IndexedSwing = SwingPoint & { index: number };

/**
 * Fractal swing points: a high strictly above the `n` highs on its left and not below the `n` on its right
 * (lows mirrored). Only points with `n` candles on both sides are returned, so they never repaint.
 */
export function findSwings(candles: readonly Candle[], n: number, scope: Scope): IndexedSwing[] {
  const out: IndexedSwing[] = [];
  for (let i = n; i + n < candles.length; i++) {
    const { high, low, time } = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - n; j <= i + n && (isHigh || isLow); j++) {
      if (j === i) continue;
      const c = candles[j];
      if (j < i ? c.high >= high : c.high > high) isHigh = false;
      if (j < i ? c.low <= low : c.low < low) isLow = false;
    }
    if (isHigh) out.push({ index: i, time, price: high, kind: 'high', scope });
    if (isLow) out.push({ index: i, time, price: low, kind: 'low', scope });
  }
  return out;
}
