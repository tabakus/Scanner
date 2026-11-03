import type { BreakSignal, Candle, Dir, LiquidityPool, Zone } from '@sm/shared';
import { impulseOrigin } from './impulse.ts';
import { detectStructure } from './structure.ts';
import type { IndexedSwing } from './swings.ts';

export interface BreakSignalOpts {
  /** Swing size of the structure that is broken (the swings passed in). */
  swingN: number;
  /** How far back (bars) a swept swing may be. */
  sweepLookback: number;
  /** The impulse needs a candle with a body at least this × ATR. */
  displacementBodyAtr: number;
  /** Displacement volume at least this × the average of the previous 20 candles is a plus. */
  volumeRatio: number;
  /** Stop goes this × ATR beyond the sweep extreme. */
  stopBufferAtr: number;
  /** Signals whose first target gives less reward-to-risk are dropped. */
  minRR: number;
  /** A signal lives this many bars after the break. */
  maxAgeBars: number;
  /** An FVG thinner than this × ATR is not an entry zone (the order block is used instead). */
  entryMinFvgAtr: number;
}

export interface BreakSignalContext {
  /** Trend of the higher timeframe's external structure. */
  htfTrend?: Dir | null;
  /** Higher-timeframe order blocks / FVGs: a sweep inside one is stronger. */
  htfZones?: readonly Zone[];
  /** Resting liquidity pools that can serve as targets. */
  pools?: readonly LiquidityPool[];
}

const VOLUME_BARS = 20;

/**
 * The latest tradeable change of character: a trend's liquidity sweep (a wick through a prior swing that
 * closes back), a displacement candle, and a close through the last internal swing (CHoCH). Entry is the
 * FVG the displacement left (or its order block), the stop sits beyond the sweep, TP1 is the nearest
 * resting liquidity past the impulse and TP2 the next one. Dropped when TP1 is under `minRR`, the stop or
 * TP1 was hit, or the break is older than `maxAgeBars`.
 */
export function findBreakSignal(
  candles: readonly Candle[],
  atrValues: readonly number[],
  swings: readonly IndexedSwing[],
  opts: BreakSignalOpts,
  ctx: BreakSignalContext,
): BreakSignal | null {
  const last = candles.length - 1;
  const atrNow = atrValues[last];
  if (last < 4 || !(atrNow > 0)) return null;

  const { breaks } = detectStructure(candles, swings, opts.swingN, { breakBy: 'close' });
  const b = breaks[breaks.length - 1];
  if (!b || b.type !== 'CHoCH' || last - b.breakIndex > opts.maxAgeBars) return null;
  const bull = b.dir === 'bull';
  const sign = bull ? 1 : -1;
  const reasons: string[] = [];

  // 1. Liquidity sweep at the end of the old trend.
  const o = impulseOrigin(candles, b);
  const extreme = bull ? candles[o].low : candles[o].high;
  const swept = swings
    .filter((s) => s.kind === (bull ? 'low' : 'high') && s.index < o && s.index >= o - opts.sweepLookback)
    .filter((s) => (bull ? s.price > extreme && candles[o].close > s.price : s.price < extreme && candles[o].close < s.price))
    .sort((x, y) => y.index - x.index)[0];
  if (!swept) return null;
  reasons.push('снятие ликвидности');
  if (ctx.htfZones?.some((z) => z.dir === b.dir && extreme <= z.top && extreme >= z.bottom)) reasons.push('зона HTF');

  // 2. Displacement.
  let disp = -1;
  let dispBody = 0;
  for (let i = o + 1; i <= b.breakIndex; i++) {
    const body = (candles[i].close - candles[i].open) * sign;
    if (body > dispBody) [disp, dispBody] = [i, body];
  }
  if (disp < 0 || dispBody < opts.displacementBodyAtr * atrNow) return null;
  reasons.push(`импульс ${(dispBody / atrNow).toFixed(1)} ATR`);
  const prev = candles.slice(Math.max(0, disp - VOLUME_BARS), disp);
  const avgVol = prev.reduce((s, c) => s + c.volume, 0) / (prev.length || 1);
  if (prev.length && avgVol > 0 && candles[disp].volume >= opts.volumeRatio * avgVol) {
    reasons.push(`объём ×${+(candles[disp].volume / avgVol).toFixed(1)}`);
  }

  // 3. Entry zone: the displacement's FVG, else the last opposite candle before the break (order block).
  let entry: BreakSignal['entry'] | null = null;
  for (let i = o + 2; i <= Math.min(b.breakIndex + 1, last) && !entry; i++) {
    const a = candles[i - 2];
    const c = candles[i];
    const gap = bull ? c.low - a.high : a.low - c.high;
    if (gap >= opts.entryMinFvgAtr * atrNow) {
      entry = { kind: 'FVG', top: bull ? c.low : a.low, bottom: bull ? a.high : c.high, startTime: candles[i - 1].time };
    }
  }
  if (!entry) {
    let k = o;
    for (let i = b.breakIndex; i >= o; i--) {
      if (bull ? candles[i].close < candles[i].open : candles[i].close > candles[i].open) {
        k = i;
        break;
      }
    }
    entry = { kind: 'OB', top: candles[k].high, bottom: candles[k].low, startTime: candles[k].time };
  }
  reasons.push(entry.kind);
  const entryPrice = (entry.top + entry.bottom) / 2;

  // 4. Stop and targets: resting liquidity beyond the impulse extreme.
  const stop = extreme - sign * opts.stopBufferAtr * atrNow;
  let impulseEnd = bull ? -Infinity : Infinity;
  for (let i = o; i <= last; i++) impulseEnd = bull ? Math.max(impulseEnd, candles[i].high) : Math.min(impulseEnd, candles[i].low);
  const unbroken = (s: IndexedSwing) => {
    for (let i = s.index + 1; i <= last; i++) if ((candles[i].close - s.price) * sign > 0) return false;
    return true;
  };
  const targets = [
    ...swings.filter((s) => s.kind === (bull ? 'high' : 'low') && unbroken(s)).map((s) => s.price),
    ...(ctx.pools ?? []).filter((p) => p.status === 'open' && (p.kind === (bull ? 'EQH' : 'EQL'))).map((p) => p.price),
  ]
    .filter((p) => (p - impulseEnd) * sign > 0)
    .sort((x, y) => (x - y) * sign);
  const tp1 = targets[0];
  if (tp1 === undefined) return null;
  const tp2 = targets.find((p) => (p - tp1) * sign > 0.5 * atrNow) ?? tp1 + (tp1 - entryPrice);
  const risk = Math.abs(entryPrice - stop);
  const rr1 = Math.abs(tp1 - entryPrice) / risk;
  if (!(rr1 >= opts.minRR)) return null;

  // 5. Still valid: no close through the stop, TP1 not reached yet.
  for (let i = b.breakIndex + 1; i <= last; i++) {
    const c = candles[i];
    if ((c.close - stop) * sign < 0) return null;
    if (((bull ? c.high : c.low) - tp1) * sign >= 0) return null;
  }

  const inZone = candles[last].close <= entry.top && candles[last].close >= entry.bottom;
  const agrees = ctx.htfTrend === b.dir;
  if (agrees) reasons.push('по тренду HTF');
  return {
    dir: b.dir,
    grade: agrees ? 'A' : 'B',
    status: inZone ? 'active' : 'waiting',
    breakTime: b.breakTime,
    breakPrice: b.price,
    sweep: { time: candles[o].time, price: extreme },
    entry,
    stop,
    tp1,
    tp2,
    rr1,
    rr2: Math.abs(tp2 - entryPrice) / risk,
    reasons,
  };
}
