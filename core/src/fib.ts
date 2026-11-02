import { correctionZone, FIB_CORRECTION, retracement, type Candle, type FibGrid, type Level } from '@sm/shared';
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
 * The retest target of a breakout: a key level broken (for real) in the impulse direction that lies
 * between the 0.236 and 0.786 retracements; the one nearest the end of the impulse wins.
 */
export function findRetest(fib: FibGrid, levels: readonly Level[]): number | undefined {
  const bull = fib.to.price > fib.from.price;
  const a = retracement(fib.from.price, fib.to.price, 0.236);
  const b = retracement(fib.from.price, fib.to.price, 0.786);
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
  const hits = levels.filter(
    (l) => l.breakout && !l.breakout.false && l.breakout.dir === (bull ? 'bull' : 'bear') && l.price >= lo && l.price <= hi,
  );
  if (hits.length === 0) return undefined;
  return hits.reduce((best, l) => (Math.abs(l.price - fib.to.price) < Math.abs(best.price - fib.to.price) ? l : best)).price;
}
