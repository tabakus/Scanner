import type { Candle } from '@sm/shared';
import { findLevels, type LevelOpts } from '../src/levels.ts';
import { rvol } from '../src/rvol.ts';
import { findSwings } from '../src/swings.ts';
import { bars, hl } from './helpers.ts';

const OPTS: LevelOpts = {
  lookback: 300, tolAtr: 0.25, minTouches: 3,
  compressionSwings: 3, compressionAtrBars: 2, compressionDistAtr: 1,
  breakoutAtr: 0.1, breakoutRvol: 2, rvolPeriod: 3, falseBreakBars: 3,
};

function levels(candles: Candle[], opts: Partial<LevelOpts> = {}, atrValues?: number[]) {
  return findLevels(candles, findSwings(candles, 1, 'internal'), atrValues ?? new Array(candles.length).fill(1), {
    ...OPTS, ...opts,
  });
}

// Peaks 10, 10.1, 9.95 at idx 1, 3, 5; troughs 8, 7, 6.
const PEAKS: Array<[number, number]> = [[9, 8.5], [10, 9], [9, 8], [10.1, 9], [9, 7], [9.95, 9], [9, 6], [8.5, 7]];

test('clusters three touches into one level', () => {
  expect(levels(hl(PEAKS))).toEqual([{
    price: 10, side: 'resistance', touches: 3, strength: 3 * (1 - 2 / 300),
    firstTime: 60_000, lastTouchTime: 300_000, compression: false, tags: [],
  }]);
});

test('ignores cluster with two touches', () => {
  const two = PEAKS.map((p, i) => (i === 5 ? ([9, 8.5] as [number, number]) : p));
  expect(levels(hl(two))).toEqual([]);
});

test('ignores swings outside lookback', () => {
  expect(levels(hl(PEAKS), { lookback: 4 })).toEqual([]);
});

// Resistance ~10 (idx 1, 3, 5) with rising swing lows 7, 8, 9; last close 9.5.
const SQUEEZE: Array<[number, number]> = [
  [9.5, 8.5], [10, 9], [9, 7], [10.05, 8.5], [9.5, 8], [9.95, 9.2], [9.8, 9], [9.7, 9.3],
];
const FALLING_ATR = [2, 2, 2, 2, 2, 1.5, 1.2, 1];

test('detects compression under resistance', () => {
  const [level] = levels(hl(SQUEEZE), {}, FALLING_ATR);
  expect(level).toMatchObject({ price: 10, side: 'resistance', compression: true });
  expect(level.compressionPoints).toEqual([
    { time: 120_000, price: 7 },
    { time: 240_000, price: 8 },
    { time: 360_000, price: 9 },
  ]);
});

test('no compression when lows not rising', () => {
  const rows = SQUEEZE.map((p, i) => (i === 4 ? ([9.5, 6.5] as [number, number]) : p));
  const [level] = levels(hl(rows), {}, FALLING_ATR);
  expect(level).toMatchObject({ price: 10, compression: false });
});

test('no compression when ATR is not contracting', () => {
  const [level] = levels(hl(SQUEEZE), {}, new Array(8).fill(1));
  expect(level.compression).toBe(false);
});

function withBreakout(volume: number, after: Array<[number, number, number, number, number]> = []) {
  const base = hl(PEAKS).map((c) => [c.open, c.high, c.low, c.close, 1] as [number, number, number, number, number]);
  return bars([...base, [9, 10.6, 9, 10.5, volume], ...after]);
}

test('breakout requires rvol 2', () => {
  expect(levels(withBreakout(1.5))[0].breakout).toBeUndefined();
  expect(levels(withBreakout(2.5))[0]).toMatchObject({
    side: 'support', breakout: { time: 8 * 60_000, dir: 'bull', false: false },
  });
});

test('false breakout when close returns within 3 bars', () => {
  const [level] = levels(withBreakout(2.5, [[10.5, 10.7, 10.2, 10.3, 1], [10.3, 10.4, 9.6, 9.8, 1]]));
  expect(level).toMatchObject({ side: 'resistance', breakout: { dir: 'bull', false: true } });
});

test('rvol with zero average volume is 0', () => {
  const candles = bars([[1, 1, 1, 1, 0], [1, 1, 1, 1, 0], [1, 1, 1, 1, 0], [1, 1, 1, 1, 5]]);
  expect(rvol(candles, 3, 3)).toBe(0);
  expect(rvol(candles, 2, 3)).toBe(0);
});

test('rvol divides by previous average', () => {
  const candles = bars([[1, 1, 1, 1, 1], [1, 1, 1, 1, 2], [1, 1, 1, 1, 3], [1, 1, 1, 1, 8]]);
  expect(rvol(candles, 3, 3)).toBe(4);
});
