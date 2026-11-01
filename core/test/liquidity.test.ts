import type { Candle } from '@sm/shared';
import { findLiquidity } from '../src/liquidity.ts';
import { findSwings } from '../src/swings.ts';
import { bars, hl } from './helpers.ts';

const HOUR = 3_600_000;
const DAY = 86_400_000;

function pools(candles: Candle[], tfMs = 60_000) {
  const swings = [...findSwings(candles, 1, 'internal'), ...findSwings(candles, 3, 'external')];
  return findLiquidity(candles, swings, new Array(candles.length).fill(1), { eqTolAtr: 0.1, tfMs });
}

const EQ = hl([[5, 4], [8, 7], [6, 5], [8.05, 7], [6, 5], [5, 4]]);

test('groups equal highs within tolerance', () => {
  expect(pools(EQ).filter((p) => p.kind === 'EQH')).toEqual([
    { kind: 'EQH', price: 8.05, times: [60_000, 180_000], status: 'open' },
  ]);
});

test('does not group when higher high between', () => {
  const candles = hl([[5, 4], [8, 7], [6, 5], [9, 7], [6, 5], [8.05, 7], [6, 5], [5, 4]]);
  expect(pools(candles).filter((p) => p.kind === 'EQH')).toEqual([]);
});

test('marks sweep on wick and close back inside', () => {
  const candles = [...EQ, ...bars([[5, 8.3, 5, 7.9]]).map((c) => ({ ...c, time: 6 * 60_000 }))];
  expect(pools(candles).find((p) => p.kind === 'EQH')).toEqual({
    kind: 'EQH', price: 8.05, times: [60_000, 180_000], status: 'swept', sweptTime: 360_000,
  });
});

function twoDays(extra: Array<[number, number, number, number]> = []): Candle[] {
  const rows: Array<[number, number, number, number]> = Array.from({ length: 48 }, () => [5, 6, 4, 5]);
  rows[5] = [5, 20, 4, 5];
  rows[7] = [5, 6, 1, 5];
  extra.forEach((r, i) => (rows[30 + i] = r));
  return bars(rows, HOUR);
}

test('previous day high/low from 1h candles', () => {
  const daily = pools(twoDays(), HOUR).filter((p) => p.kind === 'PDH' || p.kind === 'PDL');
  expect(daily).toEqual([
    { kind: 'PDH', price: 20, times: [5 * HOUR], status: 'open' },
    { kind: 'PDL', price: 1, times: [7 * HOUR], status: 'open' },
  ]);
});

test('sweep of previous day high', () => {
  const pdh = pools(twoDays([[5, 21, 4, 19]]), HOUR).find((p) => p.kind === 'PDH');
  expect(pdh).toMatchObject({ status: 'swept', sweptTime: 30 * HOUR });
});

test('drops broken pool', () => {
  expect(pools(twoDays([[5, 22, 4, 21]]), HOUR).find((p) => p.kind === 'PDH')).toBeUndefined();
});

test('no daily pools on 1d timeframe', () => {
  const candles = bars(Array.from({ length: 10 }, () => [5, 6, 4, 5] as [number, number, number, number]), DAY);
  expect(pools(candles, DAY).filter((p) => p.kind === 'PDH' || p.kind === 'PDL')).toEqual([]);
});

const MONDAY = 4 * DAY; // 1970-01-05

test('previous week high/low', () => {
  // Days from Monday 1970-01-05: a full week, then 3 days of the next one.
  const rows: Array<[number, number, number, number]> = Array.from({ length: 10 }, () => [5, 6, 4, 5]);
  rows[1] = [5, 30, 4, 5];
  const candles = bars(rows, DAY).map((c) => ({ ...c, time: c.time + MONDAY }));
  const weekly = pools(candles, HOUR * 4).filter((p) => p.kind === 'PWH');
  expect(weekly).toEqual([{ kind: 'PWH', price: 30, times: [MONDAY + DAY], status: 'open' }]);
});

test('no weekly pools when the previous week is only partly in the window', () => {
  // Starts on Thursday: the previous week's Mon–Wed are missing.
  const rows: Array<[number, number, number, number]> = Array.from({ length: 11 }, () => [5, 6, 4, 5]);
  expect(pools(bars(rows, DAY), HOUR * 4).filter((p) => p.kind === 'PWH' || p.kind === 'PWL')).toEqual([]);
});

test('no daily pools when the previous day is only partly in the window', () => {
  // 1m candles from 22:00 of day 0 to 01:00 of day 1.
  const rows: Array<[number, number, number, number]> = Array.from({ length: 180 }, () => [5, 6, 4, 5]);
  const candles = bars(rows, 60_000).map((c) => ({ ...c, time: c.time + DAY - 2 * HOUR }));
  expect(pools(candles).filter((p) => p.kind === 'PDH' || p.kind === 'PDL')).toEqual([]);
});
