import type { Candle } from '@sm/shared';
import { logicalToX, mergeBar, pricePrecision, toChartTime } from '../src/chart/bars.ts';

const bar = (time: number, close = 1): Candle => ({
  time, open: 1, high: 1, low: 1, close, volume: 1, closed: false,
});

test('mergeBar replaces last bar with same time', () => {
  expect(mergeBar([bar(0), bar(60_000, 1)], bar(60_000, 5))).toEqual([bar(0), bar(60_000, 5)]);
});

test('mergeBar appends newer bar', () => {
  expect(mergeBar([bar(0)], bar(60_000))).toEqual([bar(0), bar(60_000)]);
});

test('mergeBar ignores older bar', () => {
  const candles = [bar(0), bar(60_000)];
  expect(mergeBar(candles, bar(0, 9))).toBe(candles);
});

test('toChartTime converts ms to seconds', () => {
  expect(toChartTime(1_700_000_000_000)).toBe(1_700_000_000);
});

test('pricePrecision follows the decimals the prices actually use', () => {
  const c = (close: number) => ({ ...bar(0, close), open: close, high: close, low: close });
  expect(pricePrecision([c(78226.4), c(78226.3)])).toBe(2);
  expect(pricePrecision([c(1.2543), c(1.25)])).toBe(4);
  expect(pricePrecision([c(0.003712), c(0.0037)])).toBe(6);
  expect(pricePrecision([c(0.00000123)])).toBe(8);
  expect(pricePrecision([])).toBe(2);
});

test('logicalToX interpolates between whole bars (the chart maps fractional future positions to 0)', () => {
  // Mimics lightweight-charts: whole logicals map linearly, fractional ones past the data come back as 0.
  const chart = (l: number) => (Number.isInteger(l) ? 10 + l * 6 : 0);
  expect(logicalToX(116.8, chart)).toBeCloseTo(10 + 116.8 * 6, 10);
  expect(logicalToX(-2.5, chart)).toBeCloseTo(10 - 2.5 * 6, 10);
  expect(logicalToX(40, chart)).toBe(250);
  expect(logicalToX(3.5, () => null)).toBeNull();
});
