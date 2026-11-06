import type { BreakoutSetup, Candle, Level } from '@sm/shared';
import { atr } from '../atr.ts';
import { tolOf } from './levelEvents.ts';

export interface SetupOpts {
  /** Calculated stop, percent of the level price. */
  stopPct: number;
  /** Level touch tolerance, percent of the price. */
  tolPct: number;
  /** Daily candles (the forming one last) for the daily ATR filter; without them the filter is skipped. */
  daily?: readonly Candle[];
  atrPeriod: number;
}

const DAY = 86_400_000;
const MIN_STRENGTH = 5;
/** A waiting setup must have come together within this many bars. */
const WINDOW = 30;
/** A triggered setup (and a broken level) is followed this many bars back, until its stop or take. */
const TRADE_LOOKBACK = 300;
const NEAR_STOPS = 1;
const BIG_BAR_ATR = 1.5;
const SMALL_AVG_ATR = 0.8;
const PARANORMAL_ATR = 2;
const LONG_TAIL = 0.5;
const CLOSED_AT_HIGH_TAIL = 0.1;
const ROOM_RISKS = 4;
const DAILY_ATR_MAX = 0.75;
const LUFT = 0.2;
const REWARD = 3;
const TECH_MIN = 0.5;
const TECH_MAX = 1.2;
const DAILY_LOOKBACK = 20;

/**
 * Share of the average daily range already covered on the UTC day of `time` (the day's high − low over the
 * mean range of the 20 days before, leaving out days ≥ 2× or ≤ 1/3 of it). Null when the day or its history is missing.
 */
export function dailyAtrUsed(daily: readonly Candle[], time: number): number | null {
  const day = Math.floor(time / DAY) * DAY;
  const today = daily.find((d) => d.time === day);
  const prior = daily.filter((d) => d.time < day && d.closed).slice(-DAILY_LOOKBACK).map((d) => d.high - d.low);
  if (!today || prior.length === 0) return null;
  const raw = prior.reduce((s, r) => s + r, 0) / prior.length;
  const normal = prior.filter((r) => r < 2 * raw && r > raw / 3);
  const avg = normal.length ? normal.reduce((s, r) => s + r, 0) / normal.length : raw;
  return avg > 0 ? (today.high - today.low) / avg : null;
}

interface Candidate {
  level: Level;
  /** Index of the candle that broke the level (for levels already broken), else null. */
  brokenIdx: number | null;
}

/**
 * Breakout setups by the book (see the spec): for each level of strength ≥ 5 the latest bar of the last 30 where
 * the price came close to it with small bars squeezing in, then its outcome — waiting, triggered, or gone
 * (cancelled, stopped, taken). At most one per direction: the one at the level nearest to the price.
 * `broken` are recently broken levels of this timeframe, so a triggered setup survives the break.
 */
export function findBreakoutSetups(
  candles: readonly Candle[],
  levels: readonly Level[],
  broken: readonly { level: Level; brokenTime: number }[],
  opts: SetupOpts,
): BreakoutSetup[] {
  const last = candles.length - 1;
  if (last < opts.atrPeriod + 5) return [];
  const indexOf = new Map(candles.map((c, i) => [c.time, i]));
  const cands: Candidate[] = [
    ...levels.map((level) => ({ level, brokenIdx: null })),
    ...broken
      .map((b) => ({ level: b.level, brokenIdx: indexOf.get(b.brokenTime) ?? -1 }))
      .filter((b) => b.brokenIdx >= last - TRADE_LOOKBACK),
  ].filter((c) => c.level.strength >= MIN_STRENGTH);

  const best = new Map<BreakoutSetup['dir'], BreakoutSetup>();
  for (const cand of cands) {
    const up = cand.level.side === 'resistance';
    // Down setups are up setups on the price mirrored around zero.
    const series = up ? candles : candles.map(mirror);
    const lvl = up ? cand.level : { ...cand.level, price: -cand.level.price };
    const others = levels.map((l) => (up ? l.price : -l.price));
    const found = setupFor(series, atr(series, opts.atrPeriod), lvl, cand.brokenIdx, others, opts);
    if (!found) continue;
    const s: BreakoutSetup = up ? { ...found, dir: 'up' } : {
      ...found, dir: 'down', level: -found.level, entry: -found.entry, stop: -found.stop, take: -found.take,
    };
    const prev = best.get(s.dir);
    const close = candles[last].close;
    if (!prev || Math.abs(s.level - close) < Math.abs(prev.level - close)) best.set(s.dir, s);
  }
  return [...best.values()];
}

const mirror = (c: Candle): Candle => ({ ...c, open: -c.open, high: -c.low, low: -c.high, close: -c.close });

/** The latest up setup at `level` (a resistance) and its outcome; null when there is none or it is gone. */
function setupFor(
  c: readonly Candle[],
  atrValues: readonly number[],
  level: Level,
  brokenIdx: number | null,
  otherLevels: readonly number[],
  opts: SetupOpts,
): Omit<BreakoutSetup, 'dir'> | null {
  const last = c.length - 1;
  const L = level.price;
  const S = Math.abs(L) * opts.stopPct / 100;
  const tol = tolOf(L, opts.tolPct);
  const range = (i: number) => c[i].high - c[i].low;

  for (let i = last; i >= Math.max(4, last - TRADE_LOOKBACK); i--) {
    if (c[i].time <= level.firstTime || (brokenIdx !== null && i >= brokenIdx)) continue;
    const a = atrValues[i];
    if (!(a > 0)) continue;
    const close = c[i].close;
    const reasons: string[] = [];
    // 2. Close to the level, not through it.
    if (L - close > NEAR_STOPS * S || close > L + tol) continue;
    // 3. Small bars.
    if ([i - 2, i - 1, i].some((k) => range(k) > BIG_BAR_ATR * a)) continue;
    if ([0, 1, 2, 3, 4].reduce((s, k) => s + range(i - k), 0) / 5 > SMALL_AVG_ATR * a) continue;
    // 4. Squeeze into the level, or three ever closer closes with bars not growing.
    const closer = c[i - 2].close < c[i - 1].close && c[i - 1].close < close && range(i) <= Math.max(range(i - 1), range(i - 2));
    const squeezed = level.compression && i === last;
    if (!closer && !squeezed) continue;
    // 5. No levelling bar.
    if (close <= c[i - 1].close) continue;
    // 6. No paranormal bar.
    if ([0, 1, 2, 3, 4].some((k) => range(i - k) >= PARANORMAL_ATR * a)) continue;
    // 7. No long tail toward the level.
    const tail = c[i].high - Math.max(c[i].open, close);
    if (range(i) > 0 && tail >= LONG_TAIL * range(i)) continue;

    const entry = L + LUFT * S;
    const low3 = Math.min(c[i].low, c[i - 1].low, c[i - 2].low);
    const techRisk = entry - low3;
    const technical = techRisk >= TECH_MIN * S && techRisk <= TECH_MAX * S;
    const risk = technical ? techRisk : S;
    const stop = technical ? low3 : entry - S;
    const take = entry + REWARD * risk;
    // 8. Room to the next level.
    const next = otherLevels.filter((p) => p > L + tol).sort((x, y) => x - y)[0];
    if (next !== undefined && next - entry < ROOM_RISKS * risk) continue;
    // 9. Daily ATR not mostly used (only for a bar of the current UTC day).
    if (opts.daily?.length && Math.floor(c[i].time / DAY) === Math.floor(c[last].time / DAY)) {
      const used = dailyAtrUsed(opts.daily, Math.abs(c[i].time));
      if (used !== null && used > DAILY_ATR_MAX) continue;
      if (used !== null) reasons.push(`дневной ATR пройден на ${Math.round(used * 100)}%`);
    }

    reasons.unshift(
      `уровень: ${level.kind}, сила ${level.strength.toFixed(1)}`,
      squeezed ? 'поджатие (треугольник)' : 'закрытия всё ближе к уровню',
      'подход малыми барами',
      next === undefined ? 'запас хода: уровней дальше нет' : `запас хода ${((next - entry) / risk).toFixed(1)} R`,
    );
    if (range(i) > 0 && tail <= CLOSED_AT_HIGH_TAIL * range(i)) reasons.push('закрытие у самого края — крупный игрок набирает позицию');

    // Outcome after the bar.
    let triggered = false;
    for (let j = i + 1; j <= last; j++) {
      if (!triggered) {
        if (c[j].high >= entry) triggered = true;
        else if (entry - c[j].close > atrValues[j] || L - c[j].close > S) return null;
      }
      if (triggered && (c[j].low <= stop || c[j].high >= take)) return null;
    }
    // Only a triggered setup is followed for long; a waiting one goes stale after the window.
    if (!triggered && i < last - WINDOW) return null;
    return {
      status: triggered ? 'triggered' : 'waiting',
      level: L, levelKind: level.kind, strong: level.strong, time: c[i].time,
      entry, stop, take, risk, technicalStop: technical, reasons,
    };
  }
  return null;
}
