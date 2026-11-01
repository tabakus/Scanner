import type { Candle, Dir } from '@sm/shared';

/**
 * Where the impulse that produced a structure break started: the lowest low (bullish break)
 * or highest high (bearish break) between the broken swing and the break candle.
 */
export function impulseOrigin(
  candles: readonly Candle[],
  b: { dir: Dir; swingIndex: number; breakIndex: number },
): number {
  let best = b.swingIndex;
  for (let i = b.swingIndex + 1; i <= b.breakIndex; i++) {
    if (b.dir === 'bull' ? candles[i].low < candles[best].low : candles[i].high > candles[best].high) best = i;
  }
  return best;
}
