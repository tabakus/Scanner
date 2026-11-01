import { findSwings } from '../src/swings.ts';
import { hl } from './helpers.ts';

test('finds high and low with n=2', () => {
  const candles = hl([[1, 0.5], [2, 1], [5, 3], [2, 1], [1, 0.2], [3, 1], [4, 2]]);
  const swings = findSwings(candles, 2, 'internal');
  expect(swings).toEqual([
    { index: 2, time: 120_000, price: 5, kind: 'high', scope: 'internal' },
    { index: 4, time: 240_000, price: 0.2, kind: 'low', scope: 'internal' },
  ]);
});

test('requires n candles on the right', () => {
  const candles = hl([[1, 0.5], [2, 1], [3, 1], [9, 2], [2, 1]]);
  expect(findSwings(candles, 2, 'external').filter((s) => s.kind === 'high')).toEqual([]);
});

test('equal highs on the right do not cancel', () => {
  const candles = hl([[1, 0], [5, 0], [5, 0], [1, 0], [1, 0]]);
  const highs = findSwings(candles, 1, 'internal').filter((s) => s.kind === 'high');
  expect(highs.map((s) => s.index)).toEqual([1]);
});
