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

const SQUEEZE_POINTS = 3;
const FRESH_BARS = 50;

/**
 * Levels worth trading the breakout of: tested 3+ times on the working timeframe, not yet broken,
 * near the price, scored by what powers a breakout — touches (stops behind), a squeeze toward the level,
 * resting liquidity, a daily/weekly extreme or an HTF level at the same price, freshness and contraction.
 * Returns the best `maxPerSide` above and below the price.
 */
export function findBreakoutLevels(
  candles: readonly Candle[],
  atrValues: readonly number[],
  swings: readonly IndexedSwing[],
  opts: BreakoutLevelOpts,
  boosts: BreakoutBoosts,
): Level[] {
  const last = candles.length - 1;
  const atrNow = atrValues[last];
  if (last < 0 || !(atrNow > 0)) return [];
  const close = candles[last].close;

  const clusterOpts: LevelOpts = {
    lookback: opts.lookback, tolAtr: opts.tolAtr, minTouches: opts.minTouches,
    compressionSwings: SQUEEZE_POINTS, compressionAtrBars: 20, compressionDistAtr: opts.squeezeDistAtr,
    breakoutAtr: opts.breakoutAtr, breakoutRvol: 0, rvolPeriod: 20, falseBreakBars: 0,
  };
  const scored: Level[] = [];
  for (const c of findLevels(candles, swings, atrValues, clusterOpts)) {
    const touchIndex = indexOf(candles, c.lastTouchTime);
    const firstIndex = indexOf(candles, c.firstTime);
    const side: Level['side'] = candles[touchIndex].close < c.price ? 'resistance' : 'support';
    const margin = opts.breakoutAtr * atrNow;
    let broken = false;
    for (let j = touchIndex + 1; j <= last && !broken; j++) {
      broken = side === 'resistance' ? candles[j].close > c.price + margin : candles[j].close < c.price - margin;
    }
    if (broken || (side === 'resistance') !== (c.price > close)) continue;
    const distAtr = Math.abs(c.price - close) / atrNow;
    if (distAtr > opts.maxDistAtr) continue;

    const squeeze = findSqueeze(candles, swings, side, c.price, firstIndex, distAtr, opts);
    const near = (p: number) => Math.abs(p - c.price) <= opts.boostAtr * atrNow;
    const liquidity = boosts.pools.some((p) => (p.kind === 'EQH' || p.kind === 'EQL') && p.status === 'open' && near(p.price));
    const extremes = [...new Set(boosts.extremes.filter((e) => near(e.price)).map((e) => e.tag))];
    const htf = boosts.htfLevels.some((l) => near(l.price));
    const contracting = last >= 20 && atrValues[last] < atrValues[last - 20];

    const score = c.touches
      + (squeeze ? 3 : 0)
      + (liquidity ? 2 : 0)
      + (extremes.length ? 2 : 0)
      + (htf ? 2 : 0)
      + Math.max(0, 2 - distAtr)
      + (last - touchIndex <= FRESH_BARS ? 1 : 0)
      + (contracting ? 1 : 0);
    if (score < opts.minScore) continue;

    scored.push({
      price: c.price,
      side,
      touches: c.touches,
      strength: score,
      firstTime: c.firstTime,
      lastTouchTime: c.lastTouchTime,
      compression: !!squeeze,
      ...(squeeze ? { compressionPoints: squeeze.map((s) => ({ time: s.time, price: s.price })) } : {}),
      tags: [
        `×${c.touches}`,
        ...(squeeze ? ['поджатие'] : []),
        ...(liquidity ? ['$$'] : []),
        ...extremes,
        ...(htf ? ['HTF'] : []),
      ],
    });
  }
  // Levels closer than boostAtr × ATR are one zone: keep the stronger.
  const merged = scored
    .sort((a, b) => b.strength - a.strength)
    .filter((l, i, all) => !all.slice(0, i).some((s) => Math.abs(s.price - l.price) <= opts.boostAtr * atrNow));
  const best = (side: Level['side']) =>
    merged.filter((l) => l.side === side).sort((a, b) => b.strength - a.strength).slice(0, opts.maxPerSide);
  return [...best('resistance'), ...best('support')];
}

/**
 * Rising swing lows under a resistance (falling highs over a support) in the latest bars after the
 * level's first touch, with the price already close to the level. Returns the squeeze points or null.
 */
function findSqueeze(
  candles: readonly Candle[],
  swings: readonly IndexedSwing[],
  side: Level['side'],
  price: number,
  firstIndex: number,
  distAtr: number,
  opts: BreakoutLevelOpts,
): IndexedSwing[] | null {
  if (distAtr > opts.squeezeDistAtr) return null;
  const last = candles.length - 1;
  const kind = side === 'resistance' ? 'low' : 'high';
  const candidates = swings
    .filter((s) => s.kind === kind && s.index > firstIndex && s.index >= last - opts.squeezeBars
      && (side === 'resistance' ? s.price < price : s.price > price))
    .sort((a, b) => a.index - b.index);
  // The rising (falling) tail ending at the latest swing, up to SQUEEZE_POINTS long.
  const tail: IndexedSwing[] = [];
  for (let i = candidates.length - 1; i >= 0 && tail.length < SQUEEZE_POINTS; i--) {
    const next = tail[0];
    if (next && (side === 'resistance' ? candidates[i].price >= next.price : candidates[i].price <= next.price)) break;
    tail.unshift(candidates[i]);
  }
  return tail.length >= opts.squeezeMinSwings ? tail : null;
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
