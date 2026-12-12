import type { Candle } from '@sm/shared';

const DAY = 86_400_000;

export interface TrendSystem {
  /** 1 long, −1 short, 0 out. */
  pos: 1 | -1 | 0;
  /** Open time of the day whose close started the position. */
  since: number | null;
  /** Close beyond this level ends the position (the exit channel for the next day). */
  exit: number | null;
}

export interface DailyTrend {
  d20: TrendSystem;
  d55: TrendSystem;
  label: 'вверх, сильный' | 'вверх' | 'вверх, слабый' | 'вниз' | 'нет тренда';
  /** Close of the last closed day. */
  close: number | null;
}

/**
 * Donchian channel trend on closed daily candles, exactly as in the tested strategy (tester/engine.mts):
 * enter on a close above the highest high (below the lowest low) of the previous `nIn` days, leave on a close below
 * the lowest low (above the highest high) of the previous `nOut` days.
 */
function donchian(c: readonly Candle[], nIn: number, nOut: number, short: boolean): TrendSystem {
  let pos: TrendSystem['pos'] = 0;
  let since: number | null = null;
  for (let t = nIn; t < c.length; t++) {
    let hi = -Infinity, lo = Infinity, xl = Infinity, xh = -Infinity;
    for (let i = t - nIn; i < t; i++) {
      if (c[i].high > hi) hi = c[i].high;
      if (c[i].low < lo) lo = c[i].low;
    }
    for (let i = t - nOut; i < t; i++) {
      if (c[i].low < xl) xl = c[i].low;
      if (c[i].high > xh) xh = c[i].high;
    }
    const close = c[t].close;
    if ((pos === 1 && close < xl) || (pos === -1 && close > xh)) {
      pos = 0;
      since = null;
    }
    if (pos === 0) {
      if (close > hi) pos = 1;
      else if (short && close < lo) pos = -1;
      if (pos !== 0) since = c[t].time;
    }
  }
  let exit: number | null = null;
  if (pos !== 0 && c.length >= nOut) {
    const last = c.slice(-nOut);
    exit = pos === 1 ? Math.min(...last.map((x) => x.low)) : Math.max(...last.map((x) => x.high));
  }
  return { pos, since, exit };
}

/** Daily trend: D20 (20/10, long and short) and D55 (55/20, long only) on the closed days before `now`. */
export function dailyTrend(candles: readonly Candle[], now = Infinity): DailyTrend {
  const closed = candles.filter((x) => x.time + DAY <= now);
  const d20 = donchian(closed, 20, 10, true);
  const d55 = donchian(closed, 55, 20, false);
  const label: DailyTrend['label'] =
    d20.pos === 1 ? (d55.pos === 1 ? 'вверх, сильный' : 'вверх')
      : d20.pos === -1 ? 'вниз'
        : d55.pos === 1 ? 'вверх, слабый' : 'нет тренда';
  return { d20, d55, label, close: closed.at(-1)?.close ?? null };
}

export interface DayChannels {
  /** Open time of the day the levels apply to. */
  time: number;
  /** Highest high and lowest low of the previous 20 days: D20 entries (and the D55 exit below). */
  hi20: number;
  lo20: number;
  /** Highest high of the previous 55 days: D55 entry; null in the first 55 days. */
  hi55: number | null;
  /** Exit of the D20 position held during the day (10-day low for a long, high for a short); null when out. */
  exit10: number | null;
}

/**
 * Channel levels for every day from the 21st on, plus the day after the last candle: each from the days before it, so
 * they are known when the day opens and can be drawn on any chart timeframe.
 */
export function trendChannels(c: readonly Candle[]): DayChannels[] {
  const out: DayChannels[] = [];
  const range = (from: number, to: number) => {
    let hi = -Infinity, lo = Infinity;
    for (let i = Math.max(0, from); i < to; i++) {
      if (c[i].high > hi) hi = c[i].high;
      if (c[i].low < lo) lo = c[i].low;
    }
    return { hi, lo };
  };
  let pos: 1 | -1 | 0 = 0;
  for (let t = 20; t <= c.length; t++) {
    const r20 = range(t - 20, t);
    const r10 = range(t - 10, t);
    const time = t < c.length ? c[t].time : c[t - 1].time + DAY;
    out.push({
      time,
      hi20: r20.hi,
      lo20: r20.lo,
      hi55: t >= 55 ? range(t - 55, t).hi : null,
      exit10: pos === 1 ? r10.lo : pos === -1 ? r10.hi : null,
    });
    if (t === c.length) break;
    // The D20 state after this day's close (the same rules as donchian()).
    const close = c[t].close;
    if ((pos === 1 && close < r10.lo) || (pos === -1 && close > r10.hi)) pos = 0;
    if (pos === 0) pos = close > r20.hi ? 1 : close < r20.lo ? -1 : 0;
  }
  return out;
}
