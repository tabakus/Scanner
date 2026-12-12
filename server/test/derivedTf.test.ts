import type { Candle } from '@sm/shared';
import { aggregate, fetchDerived } from '../src/derivedTf.ts';

const M = 60_000;
const SEVEN = 7 * M;
const min = (i: number, o: Partial<Candle> = {}): Candle => ({
  time: i * M, open: i, high: i + 0.5, low: i - 0.5, close: i + 0.1, volume: 1, takerBuy: 0.5, closed: true, ...o,
});

test('seven minutes fold into one 7m bar aligned to multiples of 7 minutes', () => {
  // Minutes 5..13: bucket 0 (minutes 0-6) holds 5,6; bucket 7 holds 7..13.
  const bars = aggregate(Array.from({ length: 9 }, (_, k) => min(5 + k)), '7m');
  expect(bars.map((b) => b.time)).toEqual([0, SEVEN]);
  const b = bars[1]!;
  expect(b).toEqual({ time: SEVEN, open: 7, high: 13.5, low: 6.5, close: 13.1, volume: 7, takerBuy: 3.5, closed: true });
});

test('a bucket is open until its last minute closes', () => {
  const bars = aggregate([min(7), min(8), min(13, { closed: false })], '7m');
  expect(bars).toHaveLength(1);
  expect(bars[0]!.closed).toBe(false);
  expect(aggregate([min(7), min(8)], '7m')[0]!.closed).toBe(false);
});

test('fetchDerived reads 1m pages from the start of the history and folds them', async () => {
  const now = 100 * SEVEN + 3 * M; // inside bucket 100
  const calls: { startTime?: number; limit?: number }[] = [];
  const rest = {
    fetchKlines: vi.fn(async (_s: string, tf: string, o: { startTime?: number; limit?: number }) => {
      expect(tf).toBe('1m');
      calls.push(o);
      const from = o.startTime! / M;
      const to = Math.min(from + o.limit!, now / M + 1);
      return Array.from({ length: Math.max(0, to - from) }, (_, k) => min(from + k, { closed: from + k < now / M }));
    }),
  };
  const { candles, tail } = await fetchDerived(rest, 'BTCUSDT', '7m', { limit: 300 }, now);
  expect(candles).toHaveLength(300);
  expect(candles.at(-1)!.time).toBe(100 * SEVEN);
  expect(candles.at(-1)!.closed).toBe(false);
  expect(candles.at(-2)!.closed).toBe(true);
  // 300 bars × 7 = 2100 minutes → three pages of up to 1000.
  expect(calls.map((c) => c.startTime)).toEqual([0, 1000, 2000].map((k) => (100 - 299) * SEVEN + k * M));
  expect(calls.every((c) => c.limit === 1000)).toBe(true);
  expect(tail.map((c) => c.time / M)).toEqual([700, 701, 702, 703]);
});
