import { detectStructure } from '../src/structure.ts';
import { findSwings } from '../src/swings.ts';
import { bars } from './helpers.ts';

type Row = [number, number, number, number];
const run = (rows: Row[], breakBy: 'close' | 'wick' = 'close') => {
  const candles = bars(rows);
  return detectStructure(candles, findSwings(candles, 1, 'internal'), 1, { breakBy });
};

// Swing high 5 at index 1, swing low 2 at index 2.
const BASE: Row[] = [
  [1.5, 2, 1, 1.5],
  [3, 5, 3, 4],
  [3, 4, 2, 3],
  [3, 4.5, 2.5, 4],
];

test('first break is BOS and sets trend', () => {
  const { breaks, trend } = run([...BASE, [4, 7, 4, 6], [6, 6.5, 5, 5.5]]);
  expect(breaks).toEqual([
    { type: 'BOS', dir: 'bull', scope: 'internal', price: 5, swingTime: 60_000, breakTime: 240_000, swingIndex: 1, breakIndex: 4 },
  ]);
  expect(trend).toBe('bull');
});

test('break against trend is CHoCH', () => {
  const { breaks, trend } = run([...BASE, [4, 7, 4, 6], [6, 6.5, 5, 5.5], [5, 6, 1, 1.5]]);
  expect(breaks.map((b) => [b.type, b.dir, b.price, b.breakIndex])).toEqual([
    ['BOS', 'bull', 5, 4],
    ['CHoCH', 'bear', 2, 6],
  ]);
  expect(trend).toBe('bear');
});

test('break with trend is BOS', () => {
  const { breaks } = run([...BASE, [4, 7, 4, 6], [6, 6, 5, 5.5], [5.5, 6.5, 5.2, 6], [6, 8, 6, 7.5]]);
  expect(breaks.map((b) => [b.type, b.dir, b.price, b.breakIndex])).toEqual([
    ['BOS', 'bull', 5, 4],
    ['BOS', 'bull', 7, 7],
  ]);
});

test('swing is broken only once', () => {
  const { breaks } = run([...BASE, [4, 7, 4, 6], [6, 7, 5, 6.5], [6, 6.8, 5.5, 6.2]]);
  expect(breaks).toHaveLength(1);
});

test('wick mode breaks on high', () => {
  const rows: Row[] = [...BASE, [4, 6, 4, 4.8], [4.8, 5, 4.2, 4.5]];
  expect(run(rows, 'close').breaks).toEqual([]);
  expect(run(rows, 'wick').breaks.map((b) => b.type)).toEqual(['BOS']);
});
