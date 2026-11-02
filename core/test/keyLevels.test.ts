import type { Candle, Level, LiquidityPool } from '@sm/shared';
import {
  clusterCandidates,
  periodExtremes,
  poolCandidates,
  rangeExtremes,
  selectKeyLevels,
  type KeyLevelOpts,
  type LevelCandidate,
} from '../src/keyLevels.ts';
import { DEFAULT_ANALYSIS } from '../src/settings.ts';
import { bars, hl } from './helpers.ts';

const DAY = 86_400_000;
const MONDAY = 4 * DAY; // 1970-01-05

const OPTS = { mergeAtr: 0.25, maxPerSide: 3 };

function cand(price: number, tag: string, weight = 1, time = 0): LevelCandidate {
  return { price, tag, weight, firstTime: time, lastTouchTime: time, touches: 1 };
}

/** 20 flat candles closing at 100 with ATR 1. */
const FLAT = bars(Array.from({ length: 20 }, () => [100, 100.5, 99.5, 100] as [number, number, number, number]));
const ATR = new Array(20).fill(1);
const select = (cs: LevelCandidate[], opts: KeyLevelOpts = OPTS) =>
  selectKeyLevels(FLAT, ATR, [], cs, opts, DEFAULT_ANALYSIS.levels);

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

test('merges nearby candidates into one level with combined tags', () => {
  const levels = select([cand(110, '×3', 2), cand(110.2, 'PDH', 3), cand(120, 'PWH', 4)]);
  expect(levels.map((l) => [l.price, l.tags])).toEqual([
    [110.2, ['PDH', '×3']],
    [120, ['PWH']],
  ]);
});

test('default settings merge candidates up to 0.5 ATR apart', () => {
  const levels = select([cand(110, '×3', 2), cand(110.45, 'PDH', 3), cand(111, 'PWH', 4)], DEFAULT_ANALYSIS.keyLevels);
  expect(levels.map((l) => l.tags)).toEqual([['PDH', '×3'], ['PWH']]);
});

test('strong filter keeps only clear levels', () => {
  const touched = (price: number, tag: string, touches: number): LevelCandidate => ({ ...cand(price, tag), touches });
  const levels = select([
    touched(101, '×3', 3), // lone weak cluster
    cand(102, 'EQH', 3), // lone pool
    cand(103, 'Max', 3), // lone range extreme
    cand(104, 'PDH', 3), // lone daily extreme
    cand(97, 'PWL', 4), // weekly extreme
    touched(96, '×4', 4), // 4 touches
    cand(95, 'HTF ×3', 2), // confirmed by HTF
    cand(105, 'PDH', 3), cand(105.1, '×3', 2), // two reasons
  ], { mergeAtr: 0.25, maxPerSide: 3, strongOnly: true });
  expect(levels.map((l) => l.tags.join(' · ')).sort()).toEqual(['HTF ×3', 'PDH · ×3', 'PWL', '×4']);
});

test('default settings keep 2 strong levels per side', () => {
  const cs = [101, 102, 103, 99, 98, 97].map((p) => cand(p, p > 100 ? 'PWH' : 'PWL', 4));
  const prices = select(cs, DEFAULT_ANALYSIS.keyLevels).map((l) => l.price).sort((a, b) => a - b);
  expect(prices).toEqual([98, 99, 101, 102]);
});

test('keeps at most 3 nearest above and below', () => {
  const cs = [101, 102, 103, 104, 105, 99, 98, 97, 96].map((p) => cand(p, `L${p}`));
  const prices = select(cs).map((l) => l.price).sort((a, b) => a - b);
  expect(prices).toEqual([97, 98, 99, 101, 102, 103]);
});

test('sides follow the last close', () => {
  const [above, below] = select([cand(105, 'A'), cand(95, 'B')]).sort((a, b) => b.price - a.price);
  expect(above.side).toBe('resistance');
  expect(below.side).toBe('support');
});

test('poolCandidates keeps only unswept equal highs/lows', () => {
  const pools: LiquidityPool[] = [
    { kind: 'EQH', price: 10, times: [1, 2], status: 'open' },
    { kind: 'EQL', price: 5, times: [1, 3], status: 'swept', sweptTime: 4 },
    { kind: 'PDH', price: 12, times: [1], status: 'open' },
  ];
  expect(poolCandidates(pools).map((c) => [c.tag, c.price, c.touches])).toEqual([['EQH', 10, 2]]);
});

test('rangeExtremes returns highest high and lowest low of history', () => {
  const candles = hl([[5, 4], [9, 3], [7, 2], [6, 5]]);
  expect(rangeExtremes(candles).map((c) => [c.tag, c.price, c.firstTime])).toEqual([
    ['Max', 9, 60_000],
    ['Min', 2, 120_000],
  ]);
});

test('clusterCandidates turns clustered levels into tagged candidates', () => {
  const level: Level = {
    price: 10, side: 'resistance', touches: 4, strength: 3.5, firstTime: 1, lastTouchTime: 2, compression: false, tags: [],
  };
  expect(clusterCandidates([level], 'HTF ')).toEqual([
    { price: 10, tag: 'HTF ×4', weight: 3.5, firstTime: 1, lastTouchTime: 2, touches: 4 },
  ]);
});

test('daily extremes in MONDAY-based fixture do not crash on a single day', () => {
  const daily: Candle[] = bars([[1, 2, 0, 1]], DAY).map((c) => ({ ...c, time: c.time + MONDAY, closed: false }));
  expect(periodExtremes(daily)).toEqual([]);
});
