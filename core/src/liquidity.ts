import type { Candle, LiquidityPool } from '@sm/shared';
import type { IndexedSwing } from './swings.ts';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** 1970-01-01 was a Thursday; shifting by 3 days makes weeks start on Monday. */
const weekOf = (time: number) => Math.floor((Math.floor(time / DAY) + 3) / 7);
const weekStart = (week: number) => (week * 7 - 3) * DAY;
const dayOf = (time: number) => Math.floor(time / DAY);
const dayStart = (day: number) => day * DAY;

type Side = 'upper' | 'lower';

/** Equal highs/lows, previous day/week extremes, and their sweeps. Broken pools are dropped. */
export function findLiquidity(
  candles: readonly Candle[],
  swings: readonly IndexedSwing[],
  atrValues: readonly number[],
  opts: { eqTolAtr: number; tfMs: number },
): LiquidityPool[] {
  if (candles.length === 0) return [];
  const pools: (LiquidityPool & { from: number })[] = [
    ...equalPools(candles, swings, atrValues, opts.eqTolAtr, 'upper'),
    ...equalPools(candles, swings, atrValues, opts.eqTolAtr, 'lower'),
  ];
  if (opts.tfMs < DAY) pools.push(...periodPools(candles, dayOf, dayStart, 'PDH', 'PDL'));
  if (opts.tfMs < WEEK) pools.push(...periodPools(candles, weekOf, weekStart, 'PWH', 'PWL'));

  const out: LiquidityPool[] = [];
  for (const { from, ...pool } of pools) {
    const upper = pool.kind === 'EQH' || pool.kind === 'PDH' || pool.kind === 'PWH';
    for (let j = from; j < candles.length; j++) {
      const c = candles[j];
      if (upper ? c.close > pool.price : c.close < pool.price) {
        pool.status = 'broken';
        break;
      }
      if (pool.status === 'open' && (upper ? c.high > pool.price : c.low < pool.price)) {
        pool.status = 'swept';
        pool.sweptTime = c.time;
      }
    }
    if (pool.status !== 'broken') out.push(pool);
  }
  return out;
}

function equalPools(
  candles: readonly Candle[],
  swings: readonly IndexedSwing[],
  atrValues: readonly number[],
  tolAtr: number,
  side: Side,
): (LiquidityPool & { from: number })[] {
  const kind = side === 'upper' ? 'high' : 'low';
  const seen = new Set<number>();
  const points = swings
    .filter((s) => s.kind === kind && !seen.has(s.index) && seen.add(s.index))
    .sort((a, b) => a.index - b.index);

  const pools: (LiquidityPool & { from: number })[] = [];
  let group: IndexedSwing[] = [];
  const flush = () => {
    if (group.length >= 2) {
      const prices = group.map((g) => g.price);
      pools.push({
        kind: side === 'upper' ? 'EQH' : 'EQL',
        price: side === 'upper' ? Math.max(...prices) : Math.min(...prices),
        times: group.map((g) => g.time),
        status: 'open',
        from: group[group.length - 1].index + 1,
      });
    }
    group = [];
  };

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const tol = tolAtr * atrValues[b.index];
    const extreme = side === 'upper' ? Math.max(a.price, b.price) : Math.min(a.price, b.price);
    let clean = Math.abs(a.price - b.price) <= tol;
    for (let j = a.index + 1; clean && j < b.index; j++) {
      if (side === 'upper' ? candles[j].high > extreme : candles[j].low < extreme) clean = false;
    }
    if (clean) {
      if (group.length === 0) group.push(a);
      group.push(b);
    } else {
      flush();
    }
  }
  flush();
  return pools;
}

/** High/low of the period before the one containing the last candle; only if that period is fully in the window. */
function periodPools(
  candles: readonly Candle[],
  periodOf: (time: number) => number,
  periodStart: (period: number) => number,
  highKind: 'PDH' | 'PWH',
  lowKind: 'PDL' | 'PWL',
): (LiquidityPool & { from: number })[] {
  const target = periodOf(candles[candles.length - 1].time) - 1;
  if (candles[0].time > periodStart(target)) return [];
  let hi = -1;
  let lo = -1;
  let end = -1;
  for (let i = 0; i < candles.length; i++) {
    if (periodOf(candles[i].time) !== target) continue;
    if (hi < 0 || candles[i].high > candles[hi].high) hi = i;
    if (lo < 0 || candles[i].low < candles[lo].low) lo = i;
    end = i;
  }
  if (end < 0) return [];
  return [
    { kind: highKind, price: candles[hi].high, times: [candles[hi].time], status: 'open', from: end + 1 },
    { kind: lowKind, price: candles[lo].low, times: [candles[lo].time], status: 'open', from: end + 1 },
  ];
}
