import type { Candle, Dir, Level } from '@sm/shared';
import { rvol } from './rvol.ts';
import type { IndexedSwing } from './swings.ts';

export interface LevelOpts {
  lookback: number;
  tolAtr: number;
  minTouches: number;
  compressionSwings: number;
  compressionAtrBars: number;
  compressionDistAtr: number;
  breakoutAtr: number;
  breakoutRvol: number;
  rvolPeriod: number;
  falseBreakBars: number;
}

/**
 * Breakout levels: clusters of ≥ minTouches swing extremes within tolAtr × ATR over the lookback,
 * with compression (rising lows under resistance / falling highs over support, contracting ATR)
 * and the first volume breakout after the last touch. Sorted by strength, strongest first.
 */
export function findLevels(
  candles: readonly Candle[],
  swings: readonly IndexedSwing[],
  atrValues: readonly number[],
  opts: LevelOpts,
): Level[] {
  const last = candles.length - 1;
  const lastAtr = atrValues[last];
  if (last < 0 || !(lastAtr >= 0)) return [];
  const tol = opts.tolAtr * lastAtr;
  const recent = swings.filter((s) => s.index >= last - opts.lookback).sort((a, b) => a.price - b.price);

  const clusters: IndexedSwing[][] = [];
  for (const s of recent) {
    const cur = clusters[clusters.length - 1];
    if (cur && s.price - cur[0].price <= tol) cur.push(s);
    else clusters.push([s]);
  }

  const levels: Level[] = [];
  for (const cluster of clusters) {
    if (cluster.length < opts.minTouches) continue;
    const prices = cluster.map((s) => s.price);
    const price = median(prices);
    const first = Math.min(...cluster.map((s) => s.index));
    const lastTouch = Math.max(...cluster.map((s) => s.index));
    const close = candles[last].close;
    const side = price > close ? 'resistance' : 'support';
    const level: Level = {
      price,
      side,
      touches: cluster.length,
      strength: cluster.length * Math.max(0.1, 1 - (last - lastTouch) / opts.lookback),
      firstTime: candles[first].time,
      lastTouchTime: candles[lastTouch].time,
      ...compressionFields(candles, swings, atrValues, side, price, first, opts),
      tags: [],
    };
    const breakout = findBreakout(candles, atrValues, price, lastTouch, opts);
    if (breakout) level.breakout = breakout;
    levels.push(level);
  }
  return levels.sort((a, b) => b.strength - a.strength);
}

/** Squeeze swing points toward the level, or null when there is no compression. */
export function compressionSwings(
  candles: readonly Candle[],
  swings: readonly IndexedSwing[],
  atrValues: readonly number[],
  side: Level['side'],
  price: number,
  first: number,
  opts: LevelOpts,
): IndexedSwing[] | null {
  const last = candles.length - 1;
  if (last - opts.compressionAtrBars < 0 || !(atrValues[last] < atrValues[last - opts.compressionAtrBars])) return null;
  const dist = side === 'resistance' ? price - candles[last].close : candles[last].close - price;
  if (dist < 0 || dist > opts.compressionDistAtr * atrValues[last]) return null;

  const kind = side === 'resistance' ? 'low' : 'high';
  const pts = swings
    .filter((s) => s.kind === kind && s.index > first)
    .sort((a, b) => a.index - b.index)
    .slice(-opts.compressionSwings);
  if (pts.length < opts.compressionSwings) return null;
  for (let i = 1; i < pts.length; i++) {
    if (side === 'resistance' ? pts[i].price <= pts[i - 1].price : pts[i].price >= pts[i - 1].price) return null;
  }
  return pts;
}

/** Level fields describing a squeeze toward it. */
export function compressionFields(
  candles: readonly Candle[],
  swings: readonly IndexedSwing[],
  atrValues: readonly number[],
  side: Level['side'],
  price: number,
  first: number,
  opts: LevelOpts,
): Pick<Level, 'compression' | 'compressionPoints'> {
  const pts = compressionSwings(candles, swings, atrValues, side, price, first, opts);
  return pts ? { compression: true, compressionPoints: pts.map((p) => ({ time: p.time, price: p.price })) } : { compression: false };
}

/** First close beyond the level (away from the side price was on at the last touch) with enough volume. */
export function findBreakout(
  candles: readonly Candle[],
  atrValues: readonly number[],
  price: number,
  lastTouch: number,
  opts: LevelOpts,
): Level['breakout'] {
  const dir: Dir = candles[lastTouch].close < price ? 'bull' : 'bear';
  for (let j = lastTouch + 1; j < candles.length; j++) {
    const margin = opts.breakoutAtr * atrValues[j];
    const c = candles[j];
    const beyond = dir === 'bull' ? c.close > price + margin : c.close < price - margin;
    if (!beyond || rvol(candles, j, opts.rvolPeriod) < opts.breakoutRvol) continue;
    let isFalse = false;
    for (let k = j + 1; k <= j + opts.falseBreakBars && k < candles.length; k++) {
      if (dir === 'bull' ? candles[k].close < price : candles[k].close > price) isFalse = true;
    }
    return { time: c.time, dir, false: isFalse };
  }
  return undefined;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
