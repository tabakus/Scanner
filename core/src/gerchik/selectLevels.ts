import type { Level } from '@sm/shared';
import { clusterLevels } from './findLevels.ts';
import { tolOf } from './levelEvents.ts';

const PER_SIDE = 2;
const STRONG_MIN = 4;
const WORKING_MIN = 3;
const WORKING_MAX_DIST_ATR = 6;
/** Strength a confirmation from another timeframe adds (one touch). */
const TOUCH_BONUS = 0.5;
/**
 * Strong levels, and working levels next to a shown strong one, are one line within this many tolerances: on
 * a 4h/1d scale 0.05% is far below the noise of one candle.
 */
const MERGE_MULT = 3;

const prefix = (l: Level) => (l.source === '1d' ? 'D' : l.source);
const within = (a: Level, b: Level, tolPct: number) => Math.abs(a.price - b.price) <= MERGE_MULT * tolOf(a.price, tolPct);

/**
 * One strong set from the daily and 4h levels: a 4h level within 3 tolerances of the nearest daily one is folded
 * into it (touches and false breaks add up, strength = the higher one + one touch); other 4h levels stay.
 */
export function mergeStrong(daily: readonly Level[], h4: readonly Level[], tolPct: number): Level[] {
  const days = daily.map((d) => ({ ...d, tags: [...d.tags] }));
  const out: Level[] = [...days];
  for (const h of h4) {
    const d = days
      .filter((x) => within(x, h, tolPct))
      .sort((a, b) => Math.abs(a.price - h.price) - Math.abs(b.price - h.price))[0];
    if (!d) {
      out.push({ ...h, tags: [...h.tags] });
      continue;
    }
    d.touches += h.touches;
    d.falseBreaks += h.falseBreaks;
    d.nearTouches += h.nearTouches;
    d.strength = Math.min(10, Math.max(d.strength, h.strength) + TOUCH_BONUS);
  }
  return out;
}

/**
 * Levels for the chart: up to 2 strong (≥ 4) and 2 working (≥ 3, within 6 ATR) above and below the price, nearest
 * first. Strong levels within 3 tolerances of a stronger one are one line. A working level within 3 tolerances of a
 * shown strong level is not drawn; it adds a touch to it.
 */
export function selectLevels(
  price: number,
  atrWorking: number,
  strong: readonly Level[],
  working: readonly Level[],
  tolPct: number,
): Level[] {
  const nearest = (levels: readonly Level[]) => {
    const above = levels.filter((l) => l.price > price).sort((a, b) => a.price - b.price).slice(0, PER_SIDE);
    const below = levels.filter((l) => l.price <= price).sort((a, b) => b.price - a.price).slice(0, PER_SIDE);
    return [...above, ...below];
  };
  const strongShown = nearest(
    clusterLevels(strong.filter((l) => l.strength >= STRONG_MIN), tolPct, MERGE_MULT)
      .map((l) => ({ ...l, strong: true, tags: [prefix(l), ...l.tags.filter((t) => t !== prefix(l))] })),
  );
  const keptWorking: Level[] = [];
  for (const w of working) {
    const s = strongShown.find((x) => within(x, w, tolPct));
    if (!s) {
      keptWorking.push(w);
      continue;
    }
    s.touches += 1;
    s.strength = Math.min(10, s.strength + TOUCH_BONUS);
  }
  const maxDist = Number.isFinite(atrWorking) ? WORKING_MAX_DIST_ATR * atrWorking : Infinity;
  return [
    ...strongShown,
    ...nearest(keptWorking.filter((l) => l.strength >= WORKING_MIN && Math.abs(l.price - price) <= maxDist)),
  ].sort((a, b) => a.price - b.price);
}
