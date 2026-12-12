import { expect, test } from 'vitest';
import { atr, ema, rsi, zigzag } from '../../src/ta/swings.ts';
import { fromCloses, legs, line } from './helpers.ts';

test('EMA of a constant is the constant', () => {
  expect(ema(Array(50).fill(7), 20).at(-1)).toBeCloseTo(7, 9);
});

test('RSI of a rising series is above 70', () => {
  expect(rsi(line(100, 160, 60)).at(-1)).toBeGreaterThan(70);
});

test('ATR of a constant series is 0, not NaN', () => {
  const c = fromCloses(Array(40).fill(100), { wick: 0 });
  expect(atr(c).at(-1)).toBe(0);
});

test('zigzag of a saw finds alternating highs and lows', () => {
  const closes = legs(line(100, 130, 16), line(130, 105, 16), line(105, 140, 16), line(140, 110, 16), line(110, 150, 16));
  const s = zigzag(fromCloses(closes));
  expect(s.map((x) => x.type)).toEqual(['low', 'high', 'low', 'high', 'low', 'high']);
  expect(s[1]!.price).toBeCloseTo(130.2, 6);
  expect(s[2]!.price).toBeCloseTo(104.8, 6);
});

test('zigzag of a constant series is empty', () => {
  expect(zigzag(fromCloses(Array(60).fill(100), { wick: 0 }))).toEqual([]);
});
