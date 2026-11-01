import type { Candle, Dir, StructureBreak } from '@sm/shared';
import type { IndexedSwing } from './swings.ts';

export type IndexedBreak = StructureBreak & { swingIndex: number; breakIndex: number };

/**
 * BOS / CHoCH: a close (or wick) beyond the latest unbroken swing. A swing at index k becomes usable
 * on candles after k + n (when it is confirmed). Each swing breaks at most once.
 */
export function detectStructure(
  candles: readonly Candle[],
  swings: readonly IndexedSwing[],
  n: number,
  opts: { breakBy: 'close' | 'wick' },
): { breaks: IndexedBreak[]; trend: Dir | null } {
  const breaks: IndexedBreak[] = [];
  let trend: Dir | null = null;
  let high: IndexedSwing | null = null;
  let low: IndexedSwing | null = null;
  let next = 0;

  for (let i = 0; i < candles.length; i++) {
    while (next < swings.length && swings[next].index + n < i) {
      const s = swings[next++];
      if (s.kind === 'high') high = s;
      else low = s;
    }
    const c = candles[i];
    const up = opts.breakBy === 'close' ? c.close : c.high;
    const down = opts.breakBy === 'close' ? c.close : c.low;

    if (high && up > high.price) {
      breaks.push(makeBreak(trend === 'bear' ? 'CHoCH' : 'BOS', 'bull', high, c, i));
      trend = 'bull';
      high = null;
    }
    if (low && down < low.price) {
      breaks.push(makeBreak(trend === 'bull' ? 'CHoCH' : 'BOS', 'bear', low, c, i));
      trend = 'bear';
      low = null;
    }
  }
  return { breaks, trend };
}

function makeBreak(type: 'BOS' | 'CHoCH', dir: Dir, s: IndexedSwing, c: Candle, i: number): IndexedBreak {
  return {
    type, dir, scope: s.scope, price: s.price, swingTime: s.time, breakTime: c.time,
    swingIndex: s.index, breakIndex: i,
  };
}
