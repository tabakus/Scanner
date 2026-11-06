import type { Candle, Level, LevelKind, Timeframe } from '@sm/shared';
import { atr } from '../atr.ts';
import { breakAway, findKeyPoints } from './keyPoints.ts';
import { floatEps, scanLevel, tolOf, type LevelEvents } from './levelEvents.ts';

export interface GerchikOpts {
  /** Touch tolerance, percent of the price. */
  tolPct: number;
  /** Key points are fractals of this many candles on each side. */
  fractalN: number;
  /** A key point the price left by this many ATR is a trend reversal. */
  breakAwayAtr: number;
  /** A candle at least this many ATR tall is paranormal. */
  paranormalAtr: number;
  /** Near touch: stopped short of the level by less than this × tolerance. */
  nearMult: number;
  atrPeriod: number;
}

/** Strength base of each kind; also the order of preference when several kinds share a price. */
const BASE: Record<LevelKind, number> = { излом: 4, исторический: 3, зеркальный: 3, лимитный: 3, паранормальный: 2 };
const KIND_ORDER = Object.keys(BASE) as LevelKind[];

interface Candidate {
  price: number;
  side: Level['side'];
  /** Candle that formed the level. */
  index: number;
  kinds: Set<LevelKind>;
  newExtreme: boolean;
}

/** Price round to two significant digits, or to a half or a quarter of that step, within `tol`. */
export function isRound(price: number, tol: number): boolean {
  if (!(price > 0)) return false;
  const step = 10 ** (Math.floor(Math.log10(price)) - 1);
  // Capped, or with a wide tolerance almost every price would count as round.
  const t = Math.min(tol, step / 40) + floatEps(price);
  return [step, step / 2, step / 4].some((d) => Math.abs(price - Math.round(price / d) * d) <= t);
}

/** Strength 0–10 by the book's signs (see the spec, 4.4). */
export function levelStrength(l: {
  kind: LevelKind; touches: number; nearTouches: number; falseBreaks: number; longTail: boolean; newExtreme: boolean; round: boolean;
}): number {
  const raw = BASE[l.kind]
    + Math.min(l.touches, 4) * 0.5
    + Math.min(l.nearTouches, 3) * 0.25
    + Math.min(l.falseBreaks, 3) * 1
    + (l.longTail ? 0.5 : 0)
    + (l.newExtreme ? 0.5 : 0);
  return Math.min(10, raw * (l.round ? 1.2 : 1));
}

/**
 * Levels of one timeframe by the book: trend reversals, historical, limit and paranormal-candle levels,
 * merged within the tolerance; a level closed through that later held from the other side becomes a mirror
 * level with the opposite role. `live` are the unbroken ones; `brokenPrices` the broken ones (retest targets).
 */
export function findGerchikLevels(
  candles: readonly Candle[],
  tf: Timeframe,
  opts: GerchikOpts,
): { live: Level[]; brokenPrices: number[]; broken: { level: Level; brokenTime: number }[] } {
  const atrValues = atr(candles, opts.atrPeriod);
  const atrAt = (i: number) => {
    for (let k = i; k >= 0; k--) if (Number.isFinite(atrValues[k])) return atrValues[k];
    const n = Math.min(candles.length, i + 1);
    let sum = 0;
    for (let k = 0; k < n; k++) sum += candles[k].high - candles[k].low;
    return n ? sum / n : NaN;
  };
  const tol = (p: number) => tolOf(p, opts.tolPct);
  const cands: Candidate[] = [];
  const add = (price: number, side: Level['side'], index: number, kind: LevelKind, newExtreme = false) =>
    cands.push({ price, side, index, kinds: new Set([kind]), newExtreme });

  // Trend reversals and historical repeats, from key points.
  const kps = findKeyPoints(candles, opts.fractalN);
  for (const kp of kps) {
    const side = kp.kind === 'high' ? 'resistance' : 'support';
    if (breakAway(candles, kp, tol(kp.price)) >= opts.breakAwayAtr * atrAt(kp.index)) {
      add(kp.price, side, kp.index, 'излом', madeNewExtreme(candles, kp.index, kp.price, side, tol(kp.price)));
    }
    const twin = kps.find((o) => o !== kp && o.kind === kp.kind && o.index < kp.index && Math.abs(o.price - kp.price) <= tol(kp.price));
    if (twin) add(kp.kind === 'high' ? Math.max(kp.price, twin.price) : Math.min(kp.price, twin.price), side, twin.index, 'исторический');
  }

  // Limit levels: 3+ hits on one price in a row (one candle without a hit allowed), no breach.
  for (const side of ['resistance', 'support'] as const) {
    const up = side === 'resistance';
    const ext = (c: Candle) => (up ? c.high : c.low);
    for (let i = 0; i < candles.length; i++) {
      const ref = ext(candles[i]);
      const t = tol(ref);
      let hits = 1;
      let gaps = 0;
      let best = ref;
      for (let j = i + 1; j < candles.length; j++) {
        const e = ext(candles[j]);
        if (up ? e > ref + t : e < ref - t) break;
        if (Math.abs(e - ref) <= t) {
          hits++;
          best = up ? Math.max(best, e) : Math.min(best, e);
        } else if (++gaps > 1) break;
      }
      if (hits >= 3) add(best, side, i, 'лимитный');
    }
  }

  // Paranormal candles: both ends, once confirmed by a later touch, near touch or false break.
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    if (c.high - c.low < opts.paranormalAtr * atrAt(i - 1)) continue;
    for (const [price, side] of [[c.high, 'resistance'], [c.low, 'support']] as const) {
      const ev = scanLevel(candles, i, price, side, tol(price), opts.nearMult);
      if (ev.touches.length + ev.nearTouches.length + ev.falseBreaks.length > 0) add(price, side, i, 'паранормальный');
    }
  }

  const live: Level[] = [];
  const brokenPrices: number[] = [];
  const broken: { level: Level; brokenTime: number }[] = [];
  for (const g of cands) {
    const t = tol(g.price);
    const first = scanLevel(candles, g.index, g.price, g.side, t, opts.nearMult);
    if (first.brokenAt === null) {
      live.push(buildLevel(g, g.side, [first], t));
      continue;
    }
    const flipped: Level['side'] = g.side === 'resistance' ? 'support' : 'resistance';
    // A mirror needs the price to leave the level's zone on the other side first, then come back to it.
    const left = leftZone(candles, first.brokenAt, g.price, flipped, t, opts.nearMult);
    const after = left === null ? null : scanLevel(candles, left, g.price, flipped, t, opts.nearMult);
    const held = after !== null && after.brokenAt === null && after.touches.length + after.nearTouches.length + after.falseBreaks.length > 0;
    if (!held) {
      brokenPrices.push(g.price);
      broken.push({ level: buildLevel(g, g.side, [first], t), brokenTime: candles[first.brokenAt].time });
      continue;
    }
    // Also a broken level in its original role, so a setup triggered on this break is still followed after the retest.
    broken.push({ level: buildLevel(g, g.side, [first], t), brokenTime: candles[first.brokenAt].time });
    g.kinds.add('зеркальный');
    live.push(buildLevel(g, flipped, [first, after!], t));
  }
  return { live: clusterLevels(live, opts.tolPct), brokenPrices, broken };

  function buildLevel(g: Candidate, side: Level['side'], events: LevelEvents[], t: number): Level {
    const sum = (k: 'touches' | 'nearTouches' | 'falseBreaks') => events.reduce((s, e) => s + e[k].length, 0);
    const kind = KIND_ORDER.find((k) => g.kinds.has(k))!;
    const origin = candles[g.index];
    const range = origin.high - origin.low;
    const tail = g.side === 'resistance' ? origin.high - Math.max(origin.open, origin.close) : Math.min(origin.open, origin.close) - origin.low;
    const round = isRound(g.price, t);
    const touches = sum('touches');
    const nearTouches = sum('nearTouches');
    const falseBreaks = sum('falseBreaks');
    const lastIdx = Math.max(g.index, ...events.flatMap((e) => [...e.touches, ...e.nearTouches, ...e.falseBreaks]));
    return {
      price: g.price,
      side,
      touches,
      nearTouches,
      falseBreaks,
      strength: levelStrength({ kind, touches, nearTouches, falseBreaks, longTail: range > 0 && tail >= 0.5 * range, newExtreme: g.newExtreme, round }),
      firstTime: origin.time,
      lastTouchTime: candles[lastIdx].time,
      compression: false,
      kind,
      source: tf,
      strong: false,
      round,
      tags: [...KIND_ORDER.filter((k) => k !== kind && g.kinds.has(k)), ...(round ? ['круглый'] : [])],
    };
  }
}

/**
 * Live levels within `mult` × tolerance of a stronger one fold into it, whatever their side (strongest first, so no
 * chaining):
 * the strongest kind wins (strength moves by the difference of the bases), the other kinds become tags.
 * Sorted by price.
 */
export function clusterLevels(levels: readonly Level[], tolPct: number, mult = 1): Level[] {
  const kept: Level[] = [];
  for (const l of [...levels].sort((a, b) => b.strength - a.strength || b.firstTime - a.firstTime)) {
    // Either side: a resistance and a support on one price would be two lines on top of each other.
    const k = kept.find((x) => Math.abs(x.price - l.price) <= mult * tolOf(x.price, tolPct));
    if (!k) {
      kept.push({ ...l, tags: [...l.tags] });
      continue;
    }
    const kinds = new Set<LevelKind>([k.kind, l.kind, ...[...k.tags, ...l.tags].filter((t): t is LevelKind => t in BASE)]);
    const best = KIND_ORDER.find((x) => kinds.has(x))!;
    k.strength = Math.min(10, k.strength + BASE[best] - BASE[k.kind]);
    k.kind = best;
    k.tags = [...KIND_ORDER.filter((x) => x !== best && kinds.has(x)), ...(k.round ? ['круглый'] : [])];
  }
  return kept.sort((a, b) => a.price - b.price);
}

/** After the reversal at `index`, the move away set a new extreme beyond everything before the reversal. */
function madeNewExtreme(candles: readonly Candle[], index: number, price: number, side: Level['side'], tol: number): boolean {
  if (index === 0) return false;
  const up = side === 'resistance';
  let before = up ? Infinity : -Infinity;
  for (let k = 0; k < index; k++) before = up ? Math.min(before, candles[k].low) : Math.max(before, candles[k].high);
  for (let j = index + 1; j < candles.length; j++) {
    const c = candles[j];
    if (up ? c.high >= price - tol : c.low <= price + tol) break;
    if (up ? c.low < before : c.high > before) return true;
  }
  return false;
}

/**
 * After a break at `from`, the first candle that left the level's near zone on the new side (`side` = the role
 * after the break), or null if the price closed back through the level first or never left.
 */
function leftZone(candles: readonly Candle[], from: number, price: number, side: Level['side'], tol: number, nearMult: number): number | null {
  const eps = floatEps(price);
  const support = side === 'support';
  for (let j = from + 1; j < candles.length; j++) {
    const c = candles[j];
    if (support ? c.close < price - tol - eps : c.close > price + tol + eps) return null;
    if (support ? c.low > price + nearMult * tol + eps : c.high < price - nearMult * tol - eps) return j;
  }
  return null;
}
