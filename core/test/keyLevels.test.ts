import type { Candle } from '@sm/shared';
import { periodExtremes } from '../src/keyLevels.ts';
import { bars } from './helpers.ts';

const DAY = 86_400_000;
const MONDAY = 4 * DAY; // 1970-01-05

test('periodExtremes takes previous day, week and month from daily candles', () => {
  // Daily candles from Thu 1970-01-01 to Tue 1970-02-03 (34 days); the last one is forming.
  const rows: Array<[number, number, number, number]> = Array.from({ length: 34 }, () => [50, 60, 40, 50]);
  rows[10] = [50, 90, 40, 50]; // Sun Jan 11: in the week Jan 5–11 (not previous week of Feb 3)
  rows[30] = [50, 70, 40, 50]; // Sat Jan 31: previous month and previous week (Jan 26 – Feb 1)
  rows[32] = [50, 65, 35, 50]; // Mon Feb 2: previous day
  const daily = bars(rows, DAY).map((c, i) => ({ ...c, closed: i < 33 }));
  const ex = periodExtremes(daily);
  const byTag = Object.fromEntries(ex.map((e) => [e.tag, e.price]));
  expect(byTag).toEqual({ PDH: 65, PDL: 35, PWH: 70, PWL: 40, PMH: 90, PML: 40 });
});

test('periodExtremes is empty without daily data', () => {
  expect(periodExtremes([])).toEqual([]);
});

test('daily extremes in MONDAY-based fixture do not crash on a single day', () => {
  const daily: Candle[] = bars([[1, 2, 0, 1]], DAY).map((c) => ({ ...c, time: c.time + MONDAY, closed: false }));
  expect(periodExtremes(daily)).toEqual([]);
});
