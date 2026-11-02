import type { Candle, Level, LiquidityPool } from '@sm/shared';
import type { LevelCandidate } from './keyLevels.ts';
import { findLevels, type LevelOpts } from './levels.ts';
import type { IndexedSwing } from './swings.ts';

export interface BreakoutLevelOpts {
  /** Candles searched for touches. */
  lookback: number;
  /** Touches within tolAtr × ATR form one level. */
  tolAtr: number;
  minTouches: number;
  /** A squeeze is looked for in this many latest bars. */
  squeezeBars: number;
  /** Rising lows (falling highs) needed for a squeeze. */
  squeezeMinSwings: number;
  /** The price must be this close to the level (× ATR) for a squeeze. */
  squeezeDistAtr: number;
  /** Highs (lows) within this × ATR of each other are touches of the same horizontal level. */
  squeezeTolAtr: number;
  /** The last touch of a squeezed level must be at most this many bars old. */
  squeezeRecentBars: number;
  /** Touches of the horizontal level needed for a squeeze. */
  squeezeMinTouches: number;
  /** Levels further than this (× ATR) from the price are not shown. */
  maxDistAtr: number;
  maxPerSide: number;
  /** Levels scoring below this are too weak to trade. */
  minScore: number;
  /** A close this far beyond the level (× ATR) since the last touch means it is already broken. */
  breakoutAtr: number;
  /** Liquidity, daily/weekly extremes and HTF levels this close (× ATR) back the level. */
  boostAtr: number;
}

export interface BreakoutBoosts {
  pools: readonly LiquidityPool[];
  extremes: readonly LevelCandidate[];
  htfLevels: readonly Level[];
}

/** A triangle: a horizontal level tested by recent swings while the opposite swings close in on it. */
export interface Squeeze {
  side: Level['side'];
  price: number;
  /** Swing highs (resistance) or lows (support) sitting on the level, oldest first. */
  touches: IndexedSwing[];
  /** Rising lows (resistance) or falling highs (support) since the first touch, oldest first. */
  points: IndexedSwing[];
}

const FRESH_BARS = 50;
/** Wicks may cross the squeeze line by this × ATR. */
const LINE_TOL_ATR = 0.1;

/**
 * Levels worth trading the breakout of, best `maxPerSide` above and below the price:
 * - every squeeze (ascending/descending triangle into a horizontal level), whatever its score;
 * - unbroken levels tested 3+ times nearby, scored by touches, liquidity, a daily/weekly extreme or an
 *   HTF level at the same price, proximity, freshness and contraction.
 * `squeezeSwings` may be finer than `swings` so triangles show up sooner.
 */
export function findBreakoutLevels(
  candles: readonly Candle[],
  atrValues: readonly number[],
  swings: readonly IndexedSwing[],
  opts: BreakoutLevelOpts,
  boosts: BreakoutBoosts,
  squeezeSwings: readonly IndexedSwing[] = swings,
): Level[] {
  const last = candles.length - 1;
  const atrNow = atrValues[last];
  if (last < 0 || !(atrNow > 0)) return [];
  const close = candles[last].close;
  const squeezes = findSqueezes(candles, atrValues, squeezeSwings, opts);
  const used = new Set<Squeeze>();

  const score = (price: number, touches: number, touchIndex: number, squeezed: boolean) => {
    const near = (p: number) => Math.abs(p - price) <= opts.boostAtr * atrNow;
    const liquidity = boosts.pools.some((p) => (p.kind === 'EQH' || p.kind === 'EQL') && p.status === 'open' && near(p.price));
    const extremes = [...new Set(boosts.extremes.filter((e) => near(e.price)).map((e) => e.tag))];
    const htf = boosts.htfLevels.some((l) => near(l.price));
    const distAtr = Math.abs(price - close) / atrNow;
    const contracting = last >= 20 && atrValues[last] < atrValues[last - 20];
    const value = touches
      + (squeezed ? 3 : 0)
      + (liquidity ? 2 : 0)
      + (extremes.length ? 2 : 0)
      + (htf ? 2 : 0)
      + Math.max(0, 2 - distAtr)
      + (last - touchIndex <= FRESH_BARS ? 1 : 0)
      + (contracting ? 1 : 0);
    const tags = [
      `×${touches}`,
      ...(squeezed ? ['поджатие'] : []),
      ...(liquidity ? ['$$'] : []),
      ...extremes,
      ...(htf ? ['HTF'] : []),
    ];
    return { value, tags, distAtr };
  };

  const squeezeFields = (sq: Squeeze) => ({
    compression: true,
    compressionPoints: sq.points.map((p) => ({ time: p.time, price: p.price })),
    compressionStart: sq.touches[0].time,
  });

  const clusterOpts: LevelOpts = {
    lookback: opts.lookback, tolAtr: opts.tolAtr, minTouches: opts.minTouches,
    compressionSwings: 3, compressionAtrBars: 20, compressionDistAtr: opts.squeezeDistAtr,
    breakoutAtr: opts.breakoutAtr, breakoutRvol: 0, rvolPeriod: 20, falseBreakBars: 0,
  };
  const levels: Level[] = [];
  for (const c of findLevels(candles, swings, atrValues, clusterOpts)) {
    const touchIndex = indexOf(candles, c.lastTouchTime);
    const side: Level['side'] = candles[touchIndex].close < c.price ? 'resistance' : 'support';
    if (brokenSince(candles, touchIndex, c.price, side, opts.breakoutAtr * atrNow)) continue;
    if ((side === 'resistance') !== (c.price > close)) continue;
    const sq = squeezes.find((s) => s.side === side && Math.abs(s.price - c.price) <= opts.boostAtr * atrNow);
    const s = score(c.price, c.touches, touchIndex, !!sq);
    if (!sq && (s.distAtr > opts.maxDistAtr || s.value < opts.minScore)) continue;
    if (sq) used.add(sq);
    levels.push({
      price: c.price, side, touches: c.touches, strength: s.value, firstTime: c.firstTime, lastTouchTime: c.lastTouchTime,
      ...(sq ? squeezeFields(sq) : { compression: false }),
      tags: s.tags,
    });
  }
  for (const sq of squeezes) {
    if (used.has(sq)) continue;
    const lastTouch = sq.touches[sq.touches.length - 1];
    const s = score(sq.price, sq.touches.length, lastTouch.index, true);
    levels.push({
      price: sq.price, side: sq.side, touches: sq.touches.length, strength: s.value,
      firstTime: sq.touches[0].time, lastTouchTime: lastTouch.time, ...squeezeFields(sq), tags: s.tags,
    });
  }

  // Squeezes first, then by score; levels closer than boostAtr × ATR are one zone.
  const ranked = levels.sort((a, b) => Number(b.compression) - Number(a.compression) || b.strength - a.strength);
  const merged = ranked.filter((l, i) => !ranked.slice(0, i).some((s) => Math.abs(s.price - l.price) <= opts.boostAtr * atrNow));
  const best = (side: Level['side']) => merged.filter((l) => l.side === side).slice(0, opts.maxPerSide);
  return [...best('resistance'), ...best('support')];
}

/**
 * Ascending triangles under a resistance and descending ones over a support, at most one per side:
 * the latest swing highs (lows) sit on one horizontal within squeezeTolAtr × ATR (2+ touches, the last
 * one recent), every swing low (high) since the first touch is higher (lower) than the one before and
 * stays off the level, the level has not been closed through, and the price is near it.
 */
export function findSqueezes(
  candles: readonly Candle[],
  atrValues: readonly number[],
  swings: readonly IndexedSwing[],
  opts: BreakoutLevelOpts,
): Squeeze[] {
  const last = candles.length - 1;
  const atrNow = atrValues[last];
  if (last < 0 || !(atrNow > 0)) return [];
  const tol = opts.squeezeTolAtr * atrNow;
  const out: Squeeze[] = [];

  for (const side of ['resistance', 'support'] as const) {
    const up = side === 'resistance';
    const tests = swings
      .filter((s) => s.kind === (up ? 'high' : 'low') && s.index >= last - opts.squeezeBars)
      .sort((a, b) => a.index - b.index);
    const latest = tests[tests.length - 1];
    if (!latest || last - latest.index > opts.squeezeRecentBars) continue;

    // Walk back over the touches of the horizontal; a swing beyond it ends the pattern, smaller ones are skipped.
    const touches = [latest];
    let level = latest.price;
    for (let i = tests.length - 2; i >= 0; i--) {
      const p = tests[i].price;
      if (up ? p > level + tol : p < level - tol) break;
      if (up ? p >= level - tol : p <= level + tol) {
        touches.unshift(tests[i]);
        level = up ? Math.max(level, p) : Math.min(level, p);
      }
    }
    if (touches.length < opts.squeezeMinTouches) continue;

    const first = touches[0].index;
    const points = swings
      .filter((s) => s.kind === (up ? 'low' : 'high') && s.index > first)
      .sort((a, b) => a.index - b.index);
    if (points.length < opts.squeezeMinSwings) continue;
    const converging = points.every((p, i) =>
      (up ? p.price < level - tol : p.price > level + tol)
      && (i === 0 || (up ? p.price > points[i - 1].price : p.price < points[i - 1].price)));
    if (!converging) continue;

    if (brokenSince(candles, first, level, side, opts.breakoutAtr * atrNow)) continue;
    if (!boundariesHold(candles, side, level, tol, first, points, LINE_TOL_ATR * atrNow)) continue;
    const dist = up ? level - candles[last].close : candles[last].close - level;
    if (dist < 0 || dist > opts.squeezeDistAtr * atrNow) continue;
    out.push({ side, price: level, touches, points });
  }
  return out;
}

/**
 * Whether the triangle is intact: since the first touch no wick pierced the level by more than `tol`, and since
 * the first converging swing no wick crossed the line through the converging swings (extended past the last one)
 * by more than `lineTol`.
 */
function boundariesHold(
  candles: readonly Candle[],
  side: Level['side'],
  level: number,
  tol: number,
  firstTouch: number,
  points: readonly IndexedSwing[],
  lineTol: number,
): boolean {
  const up = side === 'resistance';
  const lineAt = (i: number) => {
    let k = points.findIndex((p) => p.index >= i);
    if (k <= 0) k = k === 0 ? 1 : points.length - 1;
    const [a, b] = [points[k - 1], points[k]];
    return a.price + ((b.price - a.price) * (i - a.index)) / (b.index - a.index);
  };
  for (let i = firstTouch + 1; i < candles.length; i++) {
    const c = candles[i];
    if (up ? c.high > level + tol : c.low < level - tol) return false;
    if (i > points[0].index && (up ? c.low < lineAt(i) - lineTol : c.high > lineAt(i) + lineTol)) return false;
  }
  return true;
}

/** Whether any candle after `from` closed beyond the level by more than `margin`. */
function brokenSince(candles: readonly Candle[], from: number, price: number, side: Level['side'], margin: number): boolean {
  for (let j = from + 1; j < candles.length; j++) {
    if (side === 'resistance' ? candles[j].close > price + margin : candles[j].close < price - margin) return true;
  }
  return false;
}

function indexOf(candles: readonly Candle[], time: number): number {
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
