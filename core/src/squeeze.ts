import type { Candle, Level } from '@sm/shared';
import { tolOf } from './gerchik/levelEvents.ts';
import type { IndexedSwing } from './swings.ts';

export interface SqueezeOpts {
  /** A squeeze is looked for in this many latest bars. */
  bars: number;
  /** Converging swings (rising lows / falling highs) needed. */
  minSwings: number;
  /** The price must be this close to the level (× ATR). */
  distAtr: number;
  /** The last touch must be at most this many bars old. */
  recentBars: number;
  /** Swing touches of the level needed. */
  minTouches: number;
}

/** Wicks may cross the converging line by this × ATR. */
const LINE_TOL_ATR = 0.1;

/**
 * Marks the levels the price is squeezed into: swing highs (lows) touch the level within the tolerance at least
 * `minTouches` times, the last one recent; every swing low (high) since the first touch is higher (lower) than the
 * one before and stays off the level; no wick has pierced the level nor crossed the converging line; the price is
 * near the level. Returns copies; the inputs are not changed.
 */
export function applySqueezes(
  candles: readonly Candle[],
  atrValues: readonly number[],
  swings: readonly IndexedSwing[],
  levels: readonly Level[],
  opts: SqueezeOpts,
  tolPct: number,
): Level[] {
  const last = candles.length - 1;
  const atrNow = atrValues[last];
  return levels.map((level) => {
    const out: Level = { ...level, compression: false };
    if (last < 0 || !(atrNow > 0)) return out;
    const up = level.side === 'resistance';
    const tol = tolOf(level.price, tolPct);
    const tests = swings
      .filter((s) => s.kind === (up ? 'high' : 'low') && s.index >= last - opts.bars)
      .sort((a, b) => a.index - b.index);
    const latest = tests[tests.length - 1];
    if (!latest || last - latest.index > opts.recentBars || Math.abs(latest.price - level.price) > tol) return out;

    // Walk back over the touches; a swing beyond the level ends the pattern, smaller ones are skipped.
    const touches = [latest];
    for (let i = tests.length - 2; i >= 0; i--) {
      const p = tests[i].price;
      if (up ? p > level.price + tol : p < level.price - tol) break;
      if (Math.abs(p - level.price) <= tol) touches.unshift(tests[i]);
    }
    if (touches.length < opts.minTouches) return out;

    const first = touches[0].index;
    const points = swings
      .filter((s) => s.kind === (up ? 'low' : 'high') && s.index > first)
      .sort((a, b) => a.index - b.index);
    if (points.length < opts.minSwings) return out;
    const converging = points.every((p, i) =>
      (up ? p.price < level.price - tol : p.price > level.price + tol)
      && (i === 0 || (up ? p.price > points[i - 1].price : p.price < points[i - 1].price)));
    if (!converging) return out;
    if (!boundariesHold(candles, up, level.price, tol, first, points, LINE_TOL_ATR * atrNow)) return out;
    const dist = up ? level.price - candles[last].close : candles[last].close - level.price;
    if (dist < 0 || dist > opts.distAtr * atrNow) return out;

    out.compression = true;
    out.compressionPoints = points.map((p) => ({ time: p.time, price: p.price }));
    out.compressionStart = candles[first].time;
    return out;
  });
}

/**
 * Since the first touch no wick pierced the level by more than `tol` nor closed beyond it, and since the first
 * converging swing no wick crossed the line through the converging swings (extended) by more than `lineTol`.
 */
function boundariesHold(
  candles: readonly Candle[],
  up: boolean,
  level: number,
  tol: number,
  firstTouch: number,
  points: readonly IndexedSwing[],
  lineTol: number,
): boolean {
  const lineAt = (i: number) => {
    let k = points.findIndex((p) => p.index >= i);
    if (k <= 0) k = k === 0 ? 1 : points.length - 1;
    const [a, b] = [points[k - 1], points[k]];
    return a.price + ((b.price - a.price) * (i - a.index)) / (b.index - a.index);
  };
  for (let i = firstTouch + 1; i < candles.length; i++) {
    const c = candles[i];
    if (up ? c.high > level + tol : c.low < level - tol) return false;
    if (i > points[0].index && (up ? c.low < lineAt(i) - lineTol : c.high > lineAt(i) + lineTol)) return false;
  }
  return true;
}
