import { atr } from '../src/index.ts';
import { bars } from './helpers.ts';

test('atr matches wilder', () => {
  // Every bar has range 2 and no gaps → TR = 2; bar 14 has range 16.
  const rows: Array<[number, number, number, number]> = Array.from({ length: 14 }, () => [10, 11, 9, 10]);
  rows.push([10, 18, 2, 10]);
  const values = atr(bars(rows), 14);
  expect(values).toHaveLength(15);
  for (let i = 0; i < 13; i++) expect(values[i]).toBeNaN();
  expect(values[13]).toBe(2);
  expect(values[14]).toBeCloseTo((2 * 13 + 16) / 14, 10);
});

test('true range includes gap from previous close', () => {
  const rows: Array<[number, number, number, number]> = [[10, 11, 9, 10], [20, 21, 19, 20]];
  // TR of bar 1 = max(21-19, |21-10|, |19-10|) = 11; period 2 → SMA of [2, 11]
  expect(atr(bars(rows), 2)[1]).toBe(6.5);
});

test('short input returns all NaN', () => {
  expect(atr(bars([[1, 2, 0, 1]]), 14).every(Number.isNaN)).toBe(true);
});
