import type { Candle } from '@sm/shared';
import { mergeBar, toChartTime } from '../src/chart/bars.ts';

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
