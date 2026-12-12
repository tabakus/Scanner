import { expect, test } from 'vitest';
import { analyze as divergence } from '../../src/ta/divergence.ts';
import { analyze as fib } from '../../src/ta/fib.ts';
import { fromCloses, input, legs, line } from './helpers.ts';

const flat = (n: number, p: number) => Array(n).fill(p);
/** A slow choppy climb: +1, -0.6 per two candles. */
const choppyUp = (from: number, pairs: number) => Array.from({ length: pairs * 2 + 1 }, (_, i) => from + Math.ceil(i / 2) * 1 - Math.floor(i / 2) * 0.6);

const bearish = legs(flat(30, 100), line(100, 130, 11), line(130, 120, 11), choppyUp(120, 30), line(132, 126, 7));

test('a higher price high with a lower RSI high is a bearish divergence', () => {
  const v = divergence(input(fromCloses(bearish)));
  expect(v.notes.join(' ')).toContain('медвежья');
  expect(v.bias).toBeLessThan(0);
});

test('a lower price low with a higher RSI low is a bullish divergence', () => {
  const v = divergence(input(fromCloses(bearish.map((p) => 260 - p))));
  expect(v.notes.join(' ')).toContain('бычья');
  expect(v.bias).toBeGreaterThan(0);
});

test('no divergence means no confidence', () => {
  expect(divergence(input(fromCloses(legs(flat(30, 100), line(100, 140, 60))))).confidence).toBe(0);
});

test('golden zone of a 100 → 200 impulse is 0.5–0.618; a pullback into it after a rise is bullish', () => {
  const v = fib(input(fromCloses(legs(flat(30, 100), line(100, 200, 41), line(200, 145, 23)))));
  const z = v.zones.find((x) => x.label.includes('0,5–0,618'))!;
  expect(z.from).toBeCloseTo(138.2, 0);
  expect(z.to).toBeCloseTo(150, 0);
  expect(v.bias).toBeGreaterThan(0);
});
