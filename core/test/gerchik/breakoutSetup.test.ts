import type { Candle, Level } from '@sm/shared';
import { dailyAtrUsed, findBreakoutSetups } from '../../src/gerchik/breakoutSetup.ts';
import { bars } from '../helpers.ts';

type Row = [number, number, number, number];
const OPTS = { stopPct: 0.5, tolPct: 0.05, atrPeriod: 14 }; // S = 0.5 at a level of 100
const level = (price: number, over: Partial<Level> = {}): Level => ({
  price, side: 'resistance', touches: 3, nearTouches: 0, falseBreaks: 1, strength: 6, firstTime: 0, lastTouchTime: 0,
  compression: false, kind: 'излом', source: '5m', strong: false, round: false, tags: [], ...over,
});
// 16 wide bars (range ~2) under the level, then small bars approaching 100 with closes ever closer.
const PREFIX: Row[] = Array.from({ length: 16 }, (_, i) => (i % 2 ? [96, 97.5, 95.5, 97] : [97, 97.6, 95.6, 96]));
const APPROACH: Row[] = [
  [98, 98.3, 97.9, 98.2], [98.2, 98.5, 98.1, 98.4], [98.4, 98.7, 98.3, 98.6], [98.6, 98.9, 98.5, 98.8],
  [98.8, 99.1, 98.7, 99], [99, 99.3, 98.9, 99.2], [99.2, 99.5, 99.1, 99.4], [99.4, 99.75, 99.3, 99.6],
  [99.6, 99.9, 99.5, 99.75],
];
const up = (approach: Row[] = APPROACH, extra: Row[] = []) => bars([...PREFIX, ...approach, ...extra]);
const run = (c: Candle[], levels: Level[] = [level(100)], opts = {}) => findBreakoutSetups(c, levels, [], { ...OPTS, ...opts });

test('setup forms on small bars closing ever closer to a strong level', () => {
  const [s] = run(up());
  expect(s).toMatchObject({ dir: 'up', status: 'waiting', level: 100, entry: 100.1, risk: 0.5, technicalStop: false });
  expect(s.stop).toBeCloseTo(99.6);
  expect(s.take).toBeCloseTo(101.6);
  expect(s.time).toBe(up()[24].time);
});

test('weak levels are skipped', () => {
  expect(run(up(), [level(100, { strength: 4.9 })])).toEqual([]);
});

test('too far from the level', () => {
  const far = APPROACH.map(([o, h, l, c]) => [o - 1, h - 1, l - 1, c - 1] as Row);
  expect(run(up(far))).toEqual([]);
});

test('big bars cancel', () => {
  const big = [...APPROACH.slice(0, 7), [99.4, 100, 97.4, 99.6], [99.6, 99.9, 99.5, 99.75]] as Row[];
  expect(run(up(big))).toEqual([]);
});

test('no approach without a squeeze or 3 ever closer closes', () => {
  const flat = [...APPROACH.slice(0, 6), [99.4, 99.9, 99.4, 99.7], [99.7, 99.85, 99.4, 99.6], [99.6, 99.9, 99.5, 99.75]] as Row[];
  expect(run(up(flat))).toEqual([]);
  expect(run(up(flat), [level(100, { compression: true })])).toHaveLength(1);
});

test('levelling bar cancels', () => {
  const lev = [...APPROACH.slice(0, 8), [99.6, 99.85, 99.45, 99.55]] as Row[];
  expect(run(up(lev), [level(100, { compression: true })])).toEqual([]);
});

test('paranormal bar cancels', () => {
  const para = [...APPROACH.slice(0, 5), [99, 99.3, 95.8, 99.2], ...APPROACH.slice(6)] as Row[];
  expect(run(up(para))).toEqual([]);
});

test('long tail toward the level cancels', () => {
  const tail = [...APPROACH.slice(0, 8), [99.6, 99.98, 99.55, 99.7]] as Row[];
  expect(run(up(tail))).toEqual([]);
});

test('not enough room to the next level', () => {
  expect(run(up(), [level(100), level(101.5)])).toEqual([]);
  expect(run(up(), [level(100), level(102.5)])).toHaveLength(1);
});

test('daily ATR mostly used cancels; no daily candles skips the filter', () => {
  const c = up();
  const DAY = 86_400_000;
  const today = Math.floor(c[c.length - 1].time / DAY) * DAY;
  const days = (todayRange: number): Candle[] => [
    ...Array.from({ length: 20 }, (_, k) => ({ time: today - (20 - k) * DAY, open: 98, high: 100, low: 96, close: 98, volume: 1, closed: true })),
    { time: today, open: 98, high: 98 + todayRange / 2, low: 98 - todayRange / 2, close: 98, volume: 1, closed: false },
  ];
  expect(dailyAtrUsed(days(3.2), c[c.length - 1].time)).toBeCloseTo(0.8);
  expect(run(c, undefined, { daily: days(3.2) })).toEqual([]);
  expect(run(c, undefined, { daily: days(2) })).toHaveLength(1);
  expect(run(c, undefined, { daily: [] })).toHaveLength(1);
});

test('technical stop within 0.5–1.2 S', () => {
  const tight = [...APPROACH.slice(0, 6), [99.45, 99.7, 99.55, 99.6], [99.6, 99.78, 99.6, 99.7], [99.7, 99.86, 99.7, 99.8]] as Row[];
  const [s] = run(up(tight));
  expect(s).toMatchObject({ technicalStop: true, stop: 99.55 });
  expect(s.risk).toBeCloseTo(0.55);
});

test('triggered when price crosses entry; dropped at stop or take', () => {
  const trig: Row = [99.75, 100.3, 99.7, 100.2];
  const [s] = run(up(APPROACH, [trig]));
  expect(s).toMatchObject({ status: 'triggered', level: 100 });
  expect(run(up(APPROACH, [trig, [100.2, 100.3, 99.5, 99.6]]))).toEqual([]); // stop 99.6 hit
  expect(run(up(APPROACH, [trig, [100.2, 101.7, 100.1, 101.6]]))).toEqual([]); // take 101.6 hit
});

test('cancelled after moving away', () => {
  expect(run(up(APPROACH, [[99.75, 99.8, 99, 99.1]]))).toEqual([]);
});

test('triggered setup survives the level break', () => {
  const c = up(APPROACH, [[99.75, 100.4, 99.7, 100.3], [100.3, 100.5, 100.2, 100.4]]);
  const s = findBreakoutSetups(c, [], [{ level: level(100), brokenTime: c[25].time }], OPTS);
  expect(s).toHaveLength(1);
  expect(s[0].status).toBe('triggered');
});

test('one setup per side, nearest level', () => {
  const s = run(up(), [level(100.02, { strength: 8 }), level(100)]);
  expect(s.map((x) => x.level)).toEqual([100]);
});

test('close at the level', () => {
  const at = [...APPROACH.slice(0, 8), [99.75, 100.05, 99.7, 100]] as Row[];
  const [s] = run(up(at));
  expect(s.entry).toBeCloseTo(100.1);
});

test('down setup mirrors up', () => {
  const mirror = (rows: Row[]) => rows.map(([o, h, l, c]) => [200 - o, 200 - l, 200 - h, 200 - c] as Row);
  const c = bars([...mirror(PREFIX), ...mirror(APPROACH)]);
  const [s] = findBreakoutSetups(c, [level(100, { side: 'support' })], [], OPTS);
  expect(s).toMatchObject({ dir: 'down', entry: 99.9 });
  expect(s.stop).toBeCloseTo(100.4);
  expect(s.take).toBeCloseTo(98.4);
});

test('a triggered setup older than 30 bars stays until stop or take', () => {
  const drift: Row[] = Array.from({ length: 40 }, (_, k) => (k % 2 ? [100.4, 100.6, 100.3, 100.5] : [100.5, 100.6, 100.3, 100.4]));
  const c = up(APPROACH, [[99.75, 100.4, 99.7, 100.3], ...drift]);
  const s = findBreakoutSetups(c, [], [{ level: level(100), brokenTime: c[25].time }], OPTS);
  expect(s.map((x) => x.status)).toEqual(['triggered']);
});
