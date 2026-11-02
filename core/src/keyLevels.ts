import type { Candle, Level, LiquidityPool } from '@sm/shared';
import { compressionFields, findBreakout, type LevelOpts } from './levels.ts';
import type { IndexedSwing } from './swings.ts';

const DAY = 86_400_000;
const dayOf = (t: number) => Math.floor(t / DAY);
/** Monday-based week number (1970-01-01 was a Thursday). */
const weekOf = (t: number) => Math.floor((dayOf(t) + 3) / 7);
const weekStart = (w: number) => (w * 7 - 3) * DAY;
const monthOf = (t: number) => {
  const d = new Date(t);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};
const monthStart = (m: number) => Date.UTC(Math.floor(m / 12), m % 12, 1);

/** A reason for a price to be a key level, before merging. */
export interface LevelCandidate {
  price: number;
  tag: string;
  /** Importance used to pick the merged price and order tags. */
  weight: number;
  firstTime: number;
  lastTouchTime: number;
  touches: number;
}

export interface KeyLevelOpts {
  /** Candidates closer than this × ATR merge into one level. */
  mergeAtr: number;
  /** Levels kept on each side of the price. */
  maxPerSide: number;
  /** Keep only clear levels (see isStrong). */
  strongOnly?: boolean;
}

const STRONG_ALONE = new Set(['PWH', 'PWL', 'PMH', 'PML']);

/**
 * A clear level: a weekly/monthly extreme, several independent reasons, 4+ touches, or confirmed by the HTF.
 * Lone daily extremes, range extremes, equal highs/lows or 3-touch clusters are too weak to draw.
 */
function isStrong(m: { tags: string[]; touches: number }): boolean {
  return m.tags.length >= 2 || m.touches >= 4 || m.tags.some((t) => STRONG_ALONE.has(t) || t.startsWith('HTF '));
}

const PERIOD_WEIGHT = { D: 3, W: 4, M: 5 } as const;

/**
 * Previous day / week / month high and low from daily candles (UTC, weeks from Monday).
 * The period containing the last candle is current; a previous period is used only if fully present.
 */
export function periodExtremes(daily: readonly Candle[]): LevelCandidate[] {
  if (daily.length === 0) return [];
  const lastTime = daily[daily.length - 1].time;
  const out: LevelCandidate[] = [];
  const periods = [
    { key: 'D' as const, of: dayOf, start: (d: number) => d * DAY },
    { key: 'W' as const, of: weekOf, start: weekStart },
    { key: 'M' as const, of: monthOf, start: monthStart },
  ];
  for (const p of periods) {
    const target = p.of(lastTime) - 1;
    if (daily[0].time > p.start(target)) continue;
    const inPeriod = daily.filter((c) => p.of(c.time) === target);
    if (inPeriod.length === 0) continue;
    const hi = inPeriod.reduce((a, b) => (b.high > a.high ? b : a));
    const lo = inPeriod.reduce((a, b) => (b.low < a.low ? b : a));
    const w = PERIOD_WEIGHT[p.key];
    out.push({ price: hi.high, tag: `P${p.key}H`, weight: w, firstTime: hi.time, lastTouchTime: hi.time, touches: 1 });
    out.push({ price: lo.low, tag: `P${p.key}L`, weight: w, firstTime: lo.time, lastTouchTime: lo.time, touches: 1 });
  }
  return out;
}

/** Highest high and lowest low of the loaded history. */
export function rangeExtremes(candles: readonly Candle[]): LevelCandidate[] {
  if (candles.length === 0) return [];
  const hi = candles.reduce((a, b) => (b.high > a.high ? b : a));
  const lo = candles.reduce((a, b) => (b.low < a.low ? b : a));
  return [
    { price: hi.high, tag: 'Max', weight: 3, firstTime: hi.time, lastTouchTime: hi.time, touches: 1 },
    { price: lo.low, tag: 'Min', weight: 3, firstTime: lo.time, lastTouchTime: lo.time, touches: 1 },
  ];
}

/** Unswept equal highs/lows: resting liquidity. */
export function poolCandidates(pools: readonly LiquidityPool[]): LevelCandidate[] {
  return pools
    .filter((p) => (p.kind === 'EQH' || p.kind === 'EQL') && p.status === 'open')
    .map((p) => ({
      price: p.price,
      tag: p.kind,
      weight: 1 + p.times.length,
      firstTime: p.times[0],
      lastTouchTime: p.times[p.times.length - 1],
      touches: p.times.length,
    }));
}

/** Multi-touch clustered levels as candidates, tagged with their touch count. */
export function clusterCandidates(levels: readonly Level[], prefix = ''): LevelCandidate[] {
  return levels.map((l) => ({
    price: l.price,
    tag: `${prefix}×${l.touches}`,
    weight: l.strength,
    firstTime: l.firstTime,
    lastTouchTime: l.lastTouchTime,
    touches: l.touches,
  }));
}

/**
 * Merges candidates within mergeAtr × ATR (price of the heaviest member, tags heaviest first) and keeps
 * the `maxPerSide` nearest levels above and below the last close, nearest first, heavier on ties.
 */
export function selectKeyLevels(
  candles: readonly Candle[],
  atrValues: readonly number[],
  swings: readonly IndexedSwing[],
  candidates: readonly LevelCandidate[],
  opts: KeyLevelOpts,
  levelOpts: LevelOpts,
): Level[] {
  const last = candles.length - 1;
  if (last < 0 || candidates.length === 0) return [];
  const lastAtr = atrValues[last];
  const tol = opts.mergeAtr * (Number.isFinite(lastAtr) ? lastAtr : 0);
  const close = candles[last].close;

  const sorted = [...candidates].sort((a, b) => a.price - b.price);
  const groups: LevelCandidate[][] = [];
  for (const c of sorted) {
    const g = groups[groups.length - 1];
    if (g && c.price - g[0].price <= tol) g.push(c);
    else groups.push([c]);
  }

  const merged = groups.map((g) => {
    const byWeight = [...g].sort((a, b) => b.weight - a.weight);
    return {
      price: byWeight[0].price,
      tags: [...new Set(byWeight.map((c) => c.tag))],
      weight: g.reduce((s, c) => s + c.weight, 0),
      firstTime: Math.min(...g.map((c) => c.firstTime)),
      lastTouchTime: Math.max(...g.map((c) => c.lastTouchTime)),
      touches: Math.max(...g.map((c) => c.touches)),
    };
  });

  const pool = opts.strongOnly ? merged.filter(isStrong) : merged;
  const pick = (side: (m: (typeof merged)[number]) => boolean) =>
    pool
      .filter(side)
      .sort((a, b) => Math.abs(a.price - close) - Math.abs(b.price - close) || b.weight - a.weight)
      .slice(0, opts.maxPerSide);
  const chosen = [...pick((m) => m.price > close), ...pick((m) => m.price <= close)];

  return chosen.map((m) => {
    const side: Level['side'] = m.price > close ? 'resistance' : 'support';
    const firstIndex = indexAtOrAfter(candles, m.firstTime);
    const touchIndex = Math.min(indexAtOrAfter(candles, m.lastTouchTime), last);
    const level: Level = {
      price: m.price,
      side,
      touches: m.touches,
      strength: m.weight,
      firstTime: m.firstTime,
      lastTouchTime: m.lastTouchTime,
      ...compressionFields(candles, swings, atrValues, side, m.price, firstIndex, levelOpts),
      tags: m.tags,
    };
    const breakout = findBreakout(candles, atrValues, m.price, touchIndex, levelOpts);
    if (breakout) level.breakout = breakout;
    return level;
  });
}

function indexAtOrAfter(candles: readonly Candle[], time: number): number {
  let lo = 0;
  let hi = candles.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
