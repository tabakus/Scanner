import type { UTCTimestamp } from 'lightweight-charts';
import type { Candle } from '@sm/shared';

/** Applies a live bar: replaces the last bar with the same time, appends a newer one, ignores older. */
export function mergeBar(candles: Candle[], bar: Candle): Candle[] {
  const last = candles[candles.length - 1];
  if (!last || bar.time > last.time) return [...candles, bar];
  if (bar.time === last.time) return [...candles.slice(0, -1), bar];
  return candles;
}

export function toChartTime(ms: number): UTCTimestamp {
  return Math.floor(ms / 1000) as UTCTimestamp;
}

/** Decimal places of a price as written (handles exponent notation like 1.23e-6). */
function decimals(x: number): number {
  const s = String(x);
  const e = s.indexOf('e-');
  if (e >= 0) {
    const mantissa = s.slice(0, e);
    const dot = mantissa.indexOf('.');
    return Number(s.slice(e + 2)) + (dot >= 0 ? mantissa.length - dot - 1 : 0);
  }
  const dot = s.indexOf('.');
  return dot >= 0 ? s.length - dot - 1 : 0;
}

/** Decimals the price scale needs: the most used by recent candle prices, between 2 and 8. */
export function pricePrecision(candles: readonly Candle[]): number {
  let max = 2;
  for (const c of candles.slice(-100)) {
    for (const p of [c.open, c.high, c.low, c.close]) max = Math.max(max, decimals(p));
  }
  return Math.min(max, 8);
}

/**
 * x of a fractional bar position. lightweight-charts maps fractional logicals past the last bar to 0,
 * so convert the two neighbouring whole positions and interpolate between them.
 */
export function logicalToX(logical: number, toX: (whole: number) => number | null): number | null {
  const lo = Math.floor(logical);
  const a = toX(lo);
  if (a === null) return null;
  if (logical === lo) return a;
  const b = toX(lo + 1);
  return b === null ? null : a + (b - a) * (logical - lo);
}

/** A candle and its volume bar in lightweight-charts form. */
export const toCandle = (c: Candle) => ({ time: toChartTime(c.time), open: c.open, high: c.high, low: c.low, close: c.close });
export const toVolume = (c: Candle) => ({
  time: toChartTime(c.time),
  value: c.volume,
  color: c.close >= c.open ? 'rgba(38,166,154,0.5)' : 'rgba(239,83,80,0.5)',
});
