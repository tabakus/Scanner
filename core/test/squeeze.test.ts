import type { Level } from '@sm/shared';
import { applySqueezes, type SqueezeOpts } from '../src/squeeze.ts';
import { findSwings } from '../src/swings.ts';
import { hl } from './helpers.ts';

const OPTS: SqueezeOpts = { bars: 60, minSwings: 2, distAtr: 1.5, recentBars: 20, minTouches: 3 };
const level = (price: number, side: Level['side']): Level => ({
  price, side, touches: 3, nearTouches: 0, falseBreaks: 0, strength: 6, firstTime: 0, lastTouchTime: 0,
  compression: false, kind: 'лимитный', source: '1m', strong: false, round: false, tags: [],
});
// These synthetic touches sit up to 0.5% apart, so the tests use a 1% tolerance.
const run = (candles: ReturnType<typeof hl>, levels: Level[]) =>
  applySqueezes(candles, new Array(candles.length).fill(1), findSwings(candles, 1, 'internal'), levels, OPTS, 1);

// Resistance 10 touched at idx 1, 3, 5; swing lows rise 7 → 8 → 9; last close 9.5.
const SQUEEZE = hl([[9.5, 8.5], [10, 9], [9, 7], [10.05, 8.5], [9.5, 8], [9.95, 9.2], [9.8, 9], [9.9, 9.6]]);

test('squeeze attaches to the level the swings converge on', () => {
  const [l, other] = run(SQUEEZE, [level(10, 'resistance'), level(5, 'support')]);
  expect(l).toMatchObject({ price: 10, compression: true, compressionStart: 60_000 });
  expect(l.compressionPoints).toEqual([{ time: 120_000, price: 7 }, { time: 240_000, price: 8 }, { time: 360_000, price: 9 }]);
  expect(other.compression).toBe(false);
});

test('descending triangle on a support', () => {
  const desc = hl([[6.5, 5.5], [6, 5], [8, 6.5], [6.5, 4.98], [7, 6], [5.9, 5.02], [6, 5.4], [5.5, 5.3]]);
  const [l] = run(desc, [level(5, 'support')]);
  expect(l.compression).toBe(true);
  expect(l.compressionPoints!.map((p) => p.price)).toEqual([8, 7, 6]);
});

test('no squeeze when a wick pierced the level', () => {
  const pierced = hl([[9.5, 8.5], [10, 9], [9, 7], [10.05, 8.5], [9.5, 8], [10.6, 9.2], [9.8, 9], [9.9, 9.6]]);
  expect(run(pierced, [level(10, 'resistance')])[0].compression).toBe(false);
});

test('no squeeze once a candle undercuts the rising lows line', () => {
  const undercut = hl([[9.5, 8.5], [10, 9], [9, 7], [10.05, 8.5], [9.5, 8], [9.95, 9.2], [9.8, 9], [9.9, 9.6], [9.85, 9.2]]);
  expect(run(undercut, [level(10, 'resistance')])[0].compression).toBe(false);
});

test('no squeeze when a low after the first touch is lower', () => {
  const dip = hl([[9.5, 8.5], [10, 9], [9, 7], [10.05, 8.5], [9.5, 6.5], [9.95, 9.2], [9.8, 9], [9.7, 9.3]]);
  expect(run(dip, [level(10, 'resistance')])[0].compression).toBe(false);
});

test('the input levels are not mutated', () => {
  const input = [level(10, 'resistance')];
  run(SQUEEZE, input);
  expect(input[0].compression).toBe(false);
});
