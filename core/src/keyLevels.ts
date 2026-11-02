import type { Candle } from '@sm/shared';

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
