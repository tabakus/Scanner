import { buildFib } from '../src/fib.ts';
import type { IndexedBreak } from '../src/structure.ts';
import { hl } from './helpers.ts';

const RATIOS = [0.236, 0.382, 0.5, 0.618, 0.705, 0.786];
const OTE: [number, number] = [0.62, 0.79];

const brk = (dir: 'bull' | 'bear', swingIndex: number, breakIndex: number): IndexedBreak => ({
  type: 'BOS', dir, scope: 'external', price: 0, swingTime: 0, breakTime: 0, swingIndex, breakIndex,
});

// Swing high at idx 1, origin low 100 at idx 2, break at idx 4, highest high 200 at idx 5.
const BULL = hl([[150, 140], [160, 150], [130, 100], [150, 120], [170, 150], [200, 180], [190, 170]]);

test('bullish grid from origin low to highest high', () => {
  const fib = buildFib(BULL, [brk('bull', 1, 4)], RATIOS, OTE)!;
  expect(fib.from).toEqual({ time: 120_000, price: 100 });
  expect(fib.to).toEqual({ time: 300_000, price: 200 });
  expect(fib.levels.find((l) => l.ratio === 0.618)!.price).toBeCloseTo(138.2, 10);
  expect(fib.ote[0]).toBeCloseTo(138, 10);
  expect(fib.ote[1]).toBeCloseTo(121, 10);
  expect(fib.equilibrium).toBe(150);
  expect(fib.levels.map((l) => l.ratio)).toEqual(RATIOS);
});

test('bearish grid mirrored', () => {
  const candles = hl([[60, 50], [55, 40], [100, 70], [80, 60], [65, 30], [40, 0], [20, 10]]);
  const fib = buildFib(candles, [brk('bear', 1, 4)], RATIOS, OTE)!;
  expect(fib.from).toEqual({ time: 120_000, price: 100 });
  expect(fib.to).toEqual({ time: 300_000, price: 0 });
  expect(fib.levels.find((l) => l.ratio === 0.618)!.price).toBeCloseTo(61.8, 10);
  expect(fib.equilibrium).toBe(50);
});

test('null without external break', () => {
  expect(buildFib(BULL, [], RATIOS, OTE)).toBeNull();
});

test('uses the last break and extends to new extreme after break', () => {
  const more = hl([[150, 140], [160, 150], [130, 100], [150, 120], [170, 150], [200, 180], [190, 170], [250, 200]]);
  const fib = buildFib(more, [brk('bear', 0, 1), brk('bull', 1, 4)], RATIOS, OTE)!;
  expect(fib.to.price).toBe(250);
});
