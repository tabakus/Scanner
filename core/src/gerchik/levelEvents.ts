import type { Candle, Level } from '@sm/shared';

/** Absolute tolerance for a level at `price`: `tolPct` percent of it. */
export function tolOf(price: number, tolPct: number): number {
  return (Math.abs(price) * tolPct) / 100;
}

/** What candles did at a level (candle indices). */
export interface LevelEvents {
  touches: number[];
  nearTouches: number[];
  falseBreaks: number[];
  /** First candle that closed beyond the level by more than the tolerance. */
  brokenAt: number | null;
}

/**
 * Candles after `from` up to the break: a close beyond the level by more than `tol` breaks it; an extreme beyond
 * with the close back is a false break; an extreme within `tol` is a touch; one that stopped short by less than
 * `nearMult × tol` is a near touch.
 */
export function scanLevel(
  candles: readonly Candle[],
  from: number,
  price: number,
  side: Level['side'],
  tol: number,
  nearMult = 3,
): LevelEvents {
  const ev: LevelEvents = { touches: [], nearTouches: [], falseBreaks: [], brokenAt: null };
  const up = side === 'resistance';
  // Prices sit on a tick grid, so a difference of exactly one tolerance must not flip on float noise.
  const eps = floatEps(price);
  for (let j = from + 1; j < candles.length; j++) {
    const c = candles[j];
    // Distance of the close and of the extreme beyond the level (positive = beyond).
    const closeBeyond = up ? c.close - price : price - c.close;
    const extBeyond = up ? c.high - price : price - c.low;
    if (closeBeyond > tol + eps) {
      ev.brokenAt = j;
      break;
    }
    if (extBeyond > tol + eps) ev.falseBreaks.push(j);
    else if (extBeyond >= -tol - eps) ev.touches.push(j);
    else if (extBeyond >= -nearMult * tol - eps) ev.nearTouches.push(j);
  }
  return ev;
}

/** Slack for comparing prices against a tolerance: far below one tick, far above float rounding error. */
export function floatEps(price: number): number {
  return Math.abs(price) * 1e-9;
}
