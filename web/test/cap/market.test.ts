import type { Candle } from '@sm/shared';
import { MarketBackground } from '../../src/cap/market.ts';
import { BASKET } from '../../src/cap/nexus.ts';

const H = 3_600_000;
const hourly = (drop: number): Candle[] =>
  Array.from({ length: 25 }, (_, i) => {
    const p = i === 24 ? 100 * (1 - drop) : 100;
    return { time: i * H, open: p, high: p, low: p, close: p, volume: 1, closed: true };
  });

test('folds the basket into breadth, skips coins that fail, and caches for five minutes', async () => {
  let now = 0;
  const calls: string[] = [];
  const m = new MarketBackground(async (s) => {
    calls.push(s);
    if (s === 'MANAUSDT') throw new Error('unknown symbol');
    return hourly(BASKET.indexOf(s) < 11 ? 0.25 : 0);
  }, () => now);
  const b = (await m.get()).get(24 * H)!;
  expect(b.n).toBe(33);
  expect(b.b20).toBeCloseTo((11 * 100) / 33, 9);
  await m.get();
  expect(calls).toHaveLength(34);
  now = 5 * 60_000;
  await m.get();
  expect(calls).toHaveLength(68);
});
