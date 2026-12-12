import { expect, test } from 'vitest';
import type { Candle } from '@sm/shared';
import { analyze as liquidity } from '../../src/ta/liquidity.ts';
import { analyze as orderblocks } from '../../src/ta/orderblocks.ts';
import { fromCloses, input, legs, line } from './helpers.ts';

const flat = (n: number, p: number) => Array(n).fill(p);

test('equal highs above the price are a liquidity pool', () => {
  const c = fromCloses(legs(flat(30, 105), line(105, 120, 16), line(120, 105, 16), line(105, 120, 16), line(120, 110, 11)));
  const z = liquidity(input(c)).zones.filter((x) => x.kind === 'liquidity');
  expect(z.some((x) => x.from >= 120.2 && x.from - 120.2 < 1)).toBe(true);
});

test('a wick through the last low that closes back is a sweep from below', () => {
  const c = fromCloses(legs(flat(30, 100), line(100, 120, 16), line(120, 110, 16), line(110, 116, 9), line(116, 112, 4)));
  const last = c.at(-1)!;
  c[c.length - 1] = { ...last, low: 107, close: 113, open: 112 };
  const v = liquidity(input(c));
  expect(v.notes.join(' ')).toContain('сбор ликвидности снизу');
  expect(v.bias).toBeGreaterThan(0);
});

test('the last bearish candle before a structure-breaking rally is a bullish order block', () => {
  const c = fromCloses(legs(flat(30, 100), line(100, 120, 16), line(120, 110, 16), line(110, 130, 16)));
  const ob = orderblocks(input(c)).zones.filter((x) => x.kind === 'ob');
  expect(ob.some((x) => Math.abs(x.from - 110) < 0.01 && x.to > 110 && x.to < 111)).toBe(true);
});

test('an order block closed through is dropped', () => {
  const c = fromCloses(legs(flat(30, 100), line(100, 120, 16), line(120, 110, 16), line(110, 130, 16), line(130, 105, 21)));
  const ob = orderblocks(input(c)).zones.filter((x) => x.kind === 'ob' && Math.abs(x.from - 110) < 0.01);
  expect(ob).toEqual([]);
});

const bar = (i: number, o: number, h: number, l: number, cl: number): Candle => ({
  time: i * 60_000, open: o, high: h, low: l, close: cl, volume: 100, closed: true,
});

function withGap(after: Candle[]): Candle[] {
  const base = fromCloses(Array(60).fill(100), { wick: 0.2 });
  const n = base.length;
  return [...base, bar(n, 100, 100.2, 99.8, 100.1), bar(n + 1, 100.1, 104, 100, 103.8), bar(n + 2, 103.8, 104.5, 103, 104.2), ...after.map((b, k) => ({ ...b, time: (n + 3 + k) * 60_000 }))];
}

test('a gap between candles 1 and 3 is a fair value gap, a filled one is not', () => {
  const open = orderblocks(input(withGap([bar(0, 104.2, 104.6, 103.5, 104.4)]))).zones.filter((x) => x.kind === 'fvg');
  expect(open.some((x) => Math.abs(x.from - 100.2) < 1e-9 && Math.abs(x.to - 103) < 1e-9)).toBe(true);
  const filled = orderblocks(input(withGap([bar(0, 104.2, 104.3, 100.1, 101)]))).zones.filter((x) => x.kind === 'fvg');
  expect(filled).toEqual([]);
});
