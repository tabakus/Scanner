import type { Candle } from '@sm/shared';

/** A candle extreme no neighbour within `n` bars on either side reached (a fractal). */
export interface KeyPoint {
  index: number;
  time: number;
  price: number;
  kind: 'high' | 'low';
}

/** Fractal highs and lows: strictly above (below) the `n` candles on each side; in time order. */
export function findKeyPoints(candles: readonly Candle[], n = 2): KeyPoint[] {
  const out: KeyPoint[] = [];
  for (let i = n; i < candles.length - n; i++) {
    let high = true;
    let low = true;
    for (let k = 1; k <= n && (high || low); k++) {
      const [a, b] = [candles[i - k], candles[i + k]];
      if (a.high >= candles[i].high || b.high >= candles[i].high) high = false;
      if (a.low <= candles[i].low || b.low <= candles[i].low) low = false;
    }
    if (high) out.push({ index: i, time: candles[i].time, price: candles[i].high, kind: 'high' });
    if (low) out.push({ index: i, time: candles[i].time, price: candles[i].low, kind: 'low' });
  }
  return out;
}

/**
 * How far the price moved away from the point (in price) after it, until a candle came back within `tol`
 * of it (that candle not counted) or the data ended.
 */
export function breakAway(candles: readonly Candle[], kp: KeyPoint, tol: number): number {
  let far = 0;
  for (let j = kp.index + 1; j < candles.length; j++) {
    const c = candles[j];
    const t = tol + Math.abs(kp.price) * 1e-9;
    if (kp.kind === 'high' ? c.high >= kp.price - t : c.low <= kp.price + t) break;
    far = Math.max(far, kp.kind === 'high' ? kp.price - c.low : c.high - kp.price);
  }
  return far;
}
