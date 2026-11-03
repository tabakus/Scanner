import type { Candle, Markup, ScreenerLevel, ScreenerRow, Setup, Timeframe } from '@sm/shared';
import { analyze } from './analyze.ts';
import { atr } from './atr.ts';
import { findLevels } from './levels.ts';
import { DEFAULT_ANALYSIS } from './settings.ts';
import { findSwings } from './swings.ts';

const MIN = 60_000;
/** Closed 1m candles needed for a score (~23 h of the 24 h loaded). */
const MIN_M1 = 1400;
/** Closed candles needed to analyse 15m / 1h. */
const MIN_BARS = 100;
/** A breakout is "fresh" for this many closed candles. */
const FRESH_BREAKOUT_BARS = 3;
const IN_PLAY = 70;
const WEIGHTS = { volume: 0.3, volatility: 0.25, oi: 0.2, level: 0.25 };
const SQUEEZE_BONUS = 0.15;

/** Groups candles into `tfMs` buckets; a bucket is closed when its last minute is in and closed. */
export function aggregate(candles: readonly Candle[], tfMs: number): Candle[] {
  const out: Candle[] = [];
  for (const c of candles) {
    const time = Math.floor(c.time / tfMs) * tfMs;
    const cur = out[out.length - 1];
    const lastMinute = c.time + MIN >= time + tfMs;
    if (cur && cur.time === time) {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume += c.volume;
      cur.closed = c.closed && lastMinute;
    } else {
      out.push({ time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume, closed: c.closed && lastMinute });
    }
  }
  return out;
}

export interface MetricsInput {
  symbol: string;
  m1: readonly Candle[];
  m15: readonly Candle[];
  /** 5m candles: only squeezes are taken from this timeframe. */
  m5?: readonly Candle[];
  h1?: readonly Candle[];
  /** Open interest samples, oldest first. */
  oi: readonly { time: number; value: number }[];
  funding: number | null;
  daily?: readonly Candle[];
}

/** Metrics and setups of one coin; `score` and `inPlay` are filled by `scoreUniverse`. */
export function computeMetrics(input: MetricsInput): ScreenerRow {
  const m1 = input.m1.filter((c) => c.closed);
  const m15 = input.m15.filter((c) => c.closed);
  const price = input.m1[input.m1.length - 1]?.close ?? 0;
  const base: ScreenerRow = {
    symbol: input.symbol, status: 'loading', score: null, inPlay: false, price,
    rvol15: null, chg1h: null, atrPct5m: null, oiChg15: null, oiChg1h: null, funding: input.funding, level: null, setups: [],
  };
  if (m1.length < MIN_M1 || m15.length < MIN_BARS) return base;

  const vol = m1.reduce((s, c) => s + c.volume, 0);
  const last15 = m1.slice(-15).reduce((s, c) => s + c.volume, 0);
  const avg15 = vol / (m1.length / 15);
  const close = m1[m1.length - 1].close;
  const hourAgo = m1[m1.length - 61];

  const m5 = aggregate(m1, 5 * MIN).filter((c) => c.closed);
  const atr5 = atr(m5, 14).at(-1);

  const ctx = { daily: input.daily };
  const markup15 = analyze(m15, '15m', undefined, ctx);
  const atr15 = atr(m15, 14).at(-1) ?? NaN;
  const nearest = [...markup15.levels].sort((a, b) => Math.abs(a.price - close) - Math.abs(b.price - close))[0];
  const level: ScreenerLevel | null = nearest && atr15 > 0
    ? { price: nearest.price, side: nearest.side, distAtr: Math.abs(nearest.price - close) / atr15, squeeze: nearest.compression, tags: nearest.tags }
    : null;

  const h1 = (input.h1 ?? []).filter((c) => c.closed);
  const m5c = (input.m5 ?? []).filter((c) => c.closed);
  const setups = [
    ...(m5c.length >= MIN_BARS ? detectSetups(m5c, analyze(m5c, '5m', undefined, ctx), '5m', ['squeeze']) : []),
    ...detectSetups(m15, markup15, '15m'),
    ...(h1.length >= MIN_BARS ? detectSetups(h1, analyze(h1, '1h', undefined, ctx), '1h') : []),
  ];

  return {
    ...base,
    status: 'ready',
    rvol15: avg15 > 0 ? last15 / avg15 : 0,
    chg1h: hourAgo ? close / hourAgo.close - 1 : null,
    atrPct5m: atr5 !== undefined && Number.isFinite(atr5) ? (atr5 / close) * 100 : null,
    oiChg15: oiChange(input.oi, 15 * MIN),
    oiChg1h: oiChange(input.oi, 60 * MIN),
    level,
    setups,
  };
}

/** Relative OI change between the latest sample and the latest one at least `ago` older. */
function oiChange(samples: readonly { time: number; value: number }[], ago: number): number | null {
  const latest = samples[samples.length - 1];
  if (!latest) return null;
  for (let i = samples.length - 2; i >= 0; i--) {
    if (samples[i].time <= latest.time - ago) return samples[i].value > 0 ? latest.value / samples[i].value - 1 : null;
  }
  return null;
}

/**
 * Setups on one timeframe: squeezes into breakout levels, fresh volume breakouts of tested levels
 * (within the last 3 closed candles, not false), and the live structure-break signal — at most one per kind and direction.
 */
export function detectSetups(
  candles: readonly Candle[],
  markup: Markup,
  tf: Timeframe,
  kinds: readonly Setup['kind'][] = ['squeeze', 'breakout', 'break'],
): Setup[] {
  const out: Setup[] = [];
  for (const l of markup.levels) {
    if (l.compression) out.push({ kind: 'squeeze', tf, dir: l.side === 'resistance' ? 'bull' : 'bear', price: l.price, time: l.lastTouchTime });
  }
  const closed = candles.filter((c) => c.closed);
  if (closed.length > 0) {
    const s = DEFAULT_ANALYSIS;
    const since = closed[Math.max(0, closed.length - FRESH_BREAKOUT_BARS)].time;
    const levels = findLevels(closed, findSwings(closed, s.swingInternal, 'internal'), atr(closed, s.atrPeriod), s.levels);
    for (const l of levels) {
      const b = l.breakout;
      if (b && !b.false && b.time >= since) out.push({ kind: 'breakout', tf, dir: b.dir, price: l.price, time: b.time });
    }
  }
  const sig = markup.signal;
  if (sig) out.push({ kind: 'break', tf, dir: sig.dir, grade: sig.grade, price: sig.breakPrice, time: sig.breakTime });
  // One badge per kind and direction: the latest event wins.
  const latest = new Map<string, Setup>();
  for (const x of out) {
    const k = x.kind + x.dir;
    if (!latest.has(k) || latest.get(k)!.time < x.time) latest.set(k, x);
  }
  return out.filter((x) => latest.get(x.kind + x.dir) === x && kinds.includes(x.kind));
}

/** Rank of each value among the others: (smaller + 0.5 × equal others) / (n − 1); null → 0, a lone value → 1. */
export function percentileRanks(values: readonly (number | null)[]): number[] {
  const present = values.filter((v): v is number => v !== null);
  return values.map((v) => {
    if (v === null) return 0;
    if (present.length === 1) return 1;
    let smaller = 0;
    let equal = -1;
    for (const p of present) {
      if (p < v) smaller++;
      else if (p === v) equal++;
    }
    return (smaller + 0.5 * equal) / (present.length - 1);
  });
}

/** In-play score 0–100 of every ready row against the others; loading rows are returned unchanged. */
export function scoreUniverse(rows: readonly ScreenerRow[]): ScreenerRow[] {
  const ready = rows.filter((r) => r.status === 'ready');
  const abs = (v: number | null) => (v === null ? null : Math.abs(v));
  const p = {
    rvol: percentileRanks(ready.map((r) => r.rvol15)),
    atr: percentileRanks(ready.map((r) => r.atrPct5m)),
    chg: percentileRanks(ready.map((r) => abs(r.chg1h))),
    oi15: percentileRanks(ready.map((r) => abs(r.oiChg15))),
    oi1h: percentileRanks(ready.map((r) => abs(r.oiChg1h))),
    funding: percentileRanks(ready.map((r) => abs(r.funding))),
    level: percentileRanks(ready.map((r) => (r.level ? -r.level.distAtr : null))),
  };
  const scores = new Map<ScreenerRow, number>();
  ready.forEach((r, i) => {
    const level = Math.min(1, p.level[i] + (r.level?.squeeze ? SQUEEZE_BONUS : 0));
    const value = WEIGHTS.volume * p.rvol[i]
      + WEIGHTS.volatility * (p.atr[i] + p.chg[i]) / 2
      + WEIGHTS.oi * (p.oi15[i] + p.oi1h[i] + p.funding[i]) / 3
      + WEIGHTS.level * level;
    scores.set(r, Math.round(value * 100 * 1e6) / 1e6);
  });
  return rows.map((r) => {
    const score = scores.get(r);
    return score === undefined ? r : { ...r, score, inPlay: score >= IN_PLAY };
  });
}
