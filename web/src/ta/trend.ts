import type { Candle } from '@sm/shared';
import { clamp, silent, type ModuleView, type TaInput } from './types.ts';
import { atr, ema } from './swings.ts';

/** Trend of one timeframe, -1..1: price against EMA50, EMA20 against EMA50, EMA50 against EMA200, EMA50 slope. */
export function trendScore(candles: Candle[]): number {
  const n = candles.length;
  if (n < 60) return 0;
  const closes = candles.map((c) => c.close);
  const a = atr(candles).at(-1)!;
  if (!(a > 0)) return 0;
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const parts = [
    Math.tanh((closes[n - 1]! - e50[n - 1]!) / (3 * a)),
    Math.tanh((e20[n - 1]! - e50[n - 1]!) / a),
    Math.tanh((e50[n - 1]! - e50[n - 11]!) / a),
  ];
  if (n >= 200) parts.push(Math.tanh((e50[n - 1]! - ema(closes, 200)[n - 1]!) / (2 * a)));
  return parts.reduce((s, x) => s + x, 0) / parts.length;
}

const word = (x: number) => (x > 0.3 ? 'вверх' : x < -0.3 ? 'вниз' : 'боковик');

export function analyze(input: TaInput): ModuleView {
  if (input.candles.length < 60) return silent('trend', 'Тренд', 'мало свечей');
  const here = trendScore(input.candles);
  const higher = trendScore(input.higher);
  const bias = clamp(0.6 * here + 0.4 * higher, -1, 1);
  return {
    id: 'trend',
    name: 'Тренд',
    bias,
    confidence: Math.abs(bias),
    zones: [],
    notes: [`рабочий таймфрейм: ${word(here)}, старший: ${word(higher)}`],
  };
}
