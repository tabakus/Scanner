import type { Level } from '@sm/shared';
import { tolOf } from './levelEvents.ts';

const PER_SIDE = 2;
const STRONG_MIN = 4;
const WORKING_MIN = 3;
const WORKING_MAX_DIST_ATR = 6;
/** Strength a confirmation from another timeframe adds (one touch). */
const TOUCH_BONUS = 0.5;

const prefix = (l: Level) => (l.source === '1d' ? 'D' : l.source);

/**
 * One strong set from the daily and 4h levels: a 4h level within the tolerance of a daily one is folded into it
 * (touches and false breaks add up, strength = the higher one + one touch); other 4h levels stay.
 */
export function mergeStrong(daily: readonly Level[], h4: readonly Level[], tolPct: number): Level[] {
  const out = daily.map((d) => ({ ...d, tags: [...d.tags] }));
  for (const h of h4) {
    const d = out.find((x) => Math.abs(x.price - h.price) <= tolOf(x.price, tolPct));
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
 * first. A working level within the tolerance of a strong one is not shown; it adds a touch to the strong one.
 */
export function selectLevels(
  price: number,
  atrWorking: number,
  strong: readonly Level[],
  working: readonly Level[],
  tolPct: number,
): Level[] {
  const strongCopy = strong.map((l) => ({ ...l, strong: true, tags: [prefix(l), ...l.tags.filter((t) => t !== prefix(l))] }));
  const keptWorking: Level[] = [];
  for (const w of working) {
    const s = strongCopy.find((x) => Math.abs(x.price - w.price) <= tolOf(x.price, tolPct));
    if (!s) {
      keptWorking.push(w);
      continue;
    }
    s.touches += 1;
    s.strength = Math.min(10, s.strength + TOUCH_BONUS);
  }
  const nearest = (levels: readonly Level[]) => {
    const above = levels.filter((l) => l.price > price).sort((a, b) => a.price - b.price).slice(0, PER_SIDE);
    const below = levels.filter((l) => l.price <= price).sort((a, b) => b.price - a.price).slice(0, PER_SIDE);
    return [...above, ...below];
  };
  const maxDist = Number.isFinite(atrWorking) ? WORKING_MAX_DIST_ATR * atrWorking : Infinity;
  return [
    ...nearest(strongCopy.filter((l) => l.strength >= STRONG_MIN)),
    ...nearest(keptWorking.filter((l) => l.strength >= WORKING_MIN && Math.abs(l.price - price) <= maxDist)),
  ].sort((a, b) => a.price - b.price);
}
