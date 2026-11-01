import type { Candle, FibGrid } from '@sm/shared';
import { impulseOrigin } from './impulse.ts';
import type { IndexedBreak } from './structure.ts';

/**
 * Retracement grid over the last external impulse: from the impulse origin to the extreme reached
 * since the break. Level price = to − (to − from) × ratio.
 */
export function buildFib(
  candles: readonly Candle[],
  externalBreaks: readonly IndexedBreak[],
  ratios: readonly number[],
  ote: [number, number],
): FibGrid | null {
  const b = externalBreaks[externalBreaks.length - 1];
  if (!b) return null;
  const bull = b.dir === 'bull';
  const o = candles[impulseOrigin(candles, b)];
  let ext = b.breakIndex;
  for (let i = b.breakIndex + 1; i < candles.length; i++) {
    if (bull ? candles[i].high > candles[ext].high : candles[i].low < candles[ext].low) ext = i;
  }
  const from = { time: o.time, price: bull ? o.low : o.high };
  const to = { time: candles[ext].time, price: bull ? candles[ext].high : candles[ext].low };
  const at = (r: number) => to.price - (to.price - from.price) * r;
  return {
    from,
    to,
    levels: ratios.map((ratio) => ({ ratio, price: at(ratio) })),
    ote: [at(ote[0]), at(ote[1])],
    equilibrium: at(0.5),
  };
}
