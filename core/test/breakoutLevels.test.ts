import type { Candle, Level, LiquidityPool } from '@sm/shared';
import { findBreakoutLevels, type BreakoutLevelOpts } from '../src/breakoutLevels.ts';
import type { LevelCandidate } from '../src/keyLevels.ts';
import { DEFAULT_ANALYSIS } from '../src/settings.ts';
import { findSwings } from '../src/swings.ts';
import { bars, hl } from './helpers.ts';

const OPTS: BreakoutLevelOpts = {
  lookback: 300, tolAtr: 0.25, minTouches: 3,
  squeezeBars: 60, squeezeMinSwings: 2, squeezeDistAtr: 1.5,
  maxDistAtr: 4, maxPerSide: 2, minScore: 5, breakoutAtr: 0.1, boostAtr: 0.5,
};

type Boosts = { pools?: LiquidityPool[]; extremes?: LevelCandidate[]; htfLevels?: Level[] };

function run(candles: Candle[], boosts: Boosts = {}, opts: Partial<BreakoutLevelOpts> = {}) {
  return findBreakoutLevels(candles, new Array(candles.length).fill(1), findSwings(candles, 1, 'internal'), { ...OPTS, ...opts }, {
    pools: boosts.pools ?? [], extremes: boosts.extremes ?? [], htfLevels: boosts.htfLevels ?? [],
  });
}

// Resistance ~10 touched at idx 1, 3, 5; swing lows rise 7 → 8 → 9; last close 9.5.
const SQUEEZE = hl([[9.5, 8.5], [10, 9], [9, 7], [10.05, 8.5], [9.5, 8], [9.95, 9.2], [9.8, 9], [9.7, 9.3]]);

test('squeeze under resistance is found, tagged and returns its points', () => {
  const [level] = run(SQUEEZE);
  expect(level).toMatchObject({ price: 10, side: 'resistance', touches: 3, compression: true });
  expect(level.tags).toEqual(['×3', 'поджатие']);
  expect(level.compressionPoints).toEqual([
    { time: 120_000, price: 7 }, { time: 240_000, price: 8 }, { time: 360_000, price: 9 },
  ]);
});

test('two rising lows at the end are a squeeze even after a lower low', () => {
  const tail = hl([[9.5, 8.5], [10, 9], [9, 7], [10.05, 8.5], [9.5, 6.5], [9.95, 9.2], [9.8, 9], [9.7, 9.3]]);
  const [level] = run(tail);
  expect(level.compressionPoints).toEqual([{ time: 240_000, price: 6.5 }, { time: 360_000, price: 9 }]);
});

test('no squeeze when the latest low is lower', () => {
  const flat = hl([[9.5, 8.5], [10, 9], [9, 7], [10.05, 8.5], [9.5, 8], [9.95, 9.2], [9.8, 6.5], [9.7, 9.3]]);
  const level = run(flat, {}, { minScore: 0 })[0];
  expect(level.compression).toBe(false);
  expect(level.tags).toEqual(['×3']);
});

test('a level broken since its last touch is not shown', () => {
  const broken = [...SQUEEZE, ...bars([[9.7, 10.6, 9.6, 10.5]]).map((c) => ({ ...c, time: 8 * 60_000 }))];
  expect(run(broken).filter((l) => l.price === 10)).toEqual([]);
});

test('liquidity, a daily extreme and the HTF behind the level add tags', () => {
  const htf: Level = {
    price: 10.1, side: 'resistance', touches: 3, strength: 3, firstTime: 0, lastTouchTime: 0, compression: false, tags: [],
  };
  const [level] = run(SQUEEZE, {
    pools: [{ kind: 'EQH', price: 10.02, times: [1, 2], status: 'open' }],
    extremes: [{ price: 10.03, tag: 'PDH', weight: 3, firstTime: 0, lastTouchTime: 0, touches: 1 }],
    htfLevels: [htf],
  });
  expect(level.tags).toEqual(['×3', 'поджатие', '$$', 'PDH', 'HTF']);
});

test('nearby levels merge into the stronger one', () => {
  const twin = hl([
    [9, 8], [10, 9], [8.5, 7.5], [10.35, 9], [8.5, 7.6], [10.02, 9], [8.5, 7.7], [10.37, 9],
    [8.5, 7.8], [9.98, 9], [8.5, 7.9], [10.33, 9], [8.6, 8], [9, 8.5],
  ]);
  expect(run(twin, {}, { minScore: 0 }).filter((l) => l.side === 'resistance')).toHaveLength(1);
});

test('weak levels below the score threshold are dropped', () => {
  const flat = hl([[9.5, 8.5], [10, 9], [9, 7], [10.05, 8.5], [9.5, 8], [9.95, 9.2], [9.8, 6.5], [9.7, 9.3]]);
  expect(run(flat, {}, { minScore: 6 })).toEqual([]);
});

test('levels too far from the price are dropped', () => {
  expect(run(SQUEEZE, {}, { maxDistAtr: 0.2 })).toEqual([]);
});

test('default settings exist for breakout levels', () => {
  expect(DEFAULT_ANALYSIS.breakoutLevels).toMatchObject({ maxPerSide: 2, minTouches: 3, squeezeDistAtr: 1.5 });
});
