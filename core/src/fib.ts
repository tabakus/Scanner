import { correctionZone, FIB_CORRECTION, retracement, type Candle, type FibGrid } from '@sm/shared';
import { impulseOrigin } from './impulse.ts';
import type { IndexedBreak } from './structure.ts';

/**
 * Retracement grid over the last external impulse: from the impulse origin to the extreme reached
 * since the break (the latest one at least minRange tall). Level price = to − (to − from) × ratio.
 * Includes the expected pullback zone.
 */
export function buildFib(
  candles: readonly Candle[],
  externalBreaks: readonly IndexedBreak[],
  ratios: readonly number[],
  ote: [number, number],
  correction: [number, number] = FIB_CORRECTION,
  /** Impulses smaller than this price range are ignored in favour of the previous one. */
  minRange = 0,
): FibGrid | null {
  let impulse: { from: { time: number; price: number }; to: { time: number; price: number } } | null = null;
  for (let k = externalBreaks.length - 1; k >= 0 && !impulse; k--) {
    const b = externalBreaks[k];
    const bull = b.dir === 'bull';
    const o = candles[impulseOrigin(candles, b)];
    let ext = b.breakIndex;
    for (let i = b.breakIndex + 1; i < candles.length; i++) {
      if (bull ? candles[i].high > candles[ext].high : candles[i].low < candles[ext].low) ext = i;
    }
    const from = { time: o.time, price: bull ? o.low : o.high };
    const to = { time: candles[ext].time, price: bull ? candles[ext].high : candles[ext].low };
    if (Math.abs(to.price - from.price) >= minRange) impulse = { from, to };
  }
  if (!impulse) return null;
  const { from, to } = impulse;
  const at = (r: number) => retracement(from.price, to.price, r);
  return {
    from,
    to,
    levels: ratios.map((ratio) => ({ ratio, price: at(ratio) })),
    ote: [at(ote[0]), at(ote[1])],
    equilibrium: at(0.5),
    correction: correctionZone(from.price, to.price, correction),
  };
}

/**
 * The retest target of a breakout: a broken level that lies between the 0.236 and 0.786 retracements of the
 * impulse; the one nearest the end of the impulse wins.
 */
export function findRetest(fib: FibGrid, brokenPrices: readonly number[]): number | undefined {
  const a = retracement(fib.from.price, fib.to.price, 0.236);
  const b = retracement(fib.from.price, fib.to.price, 0.786);
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
  const hits = brokenPrices.filter((p) => p >= lo && p <= hi);
  if (hits.length === 0) return undefined;
  return hits.reduce((best, p) => (Math.abs(p - fib.to.price) < Math.abs(best - fib.to.price) ? p : best));
}
