import type { Candle, Zone } from '@sm/shared';
import { findBreakSignal, type BreakSignalOpts } from '../src/structureBreak.ts';
import { DEFAULT_ANALYSIS } from '../src/settings.ts';
import { findSwings } from '../src/swings.ts';
import { bars } from './helpers.ts';

type Row = [number, number, number, number, number?];
const OPTS: BreakSignalOpts = {
  swingN: 1, sweepLookback: 100, displacementBodyAtr: 1.2, volumeRatio: 1.5,
  stopBufferAtr: 0.2, minRR: 2, maxAgeBars: 20, entryMinFvgAtr: 0.1,
};

// Downtrend with lower highs (30, 26, 17.5) and lows (17, 16); i6 sweeps the 16 low and closes back above;
// i7 is a 2.4-ATR displacement closing above the 17.5 high (CHoCH up) and leaves an FVG [17.4, 18.3]; i9 pulls back into it.
const BULL: Row[] = [
  [19, 20, 18.5, 19],
  [19, 30, 18.8, 20],
  [18.6, 18.7, 17, 17.5],
  [17.5, 26, 17.2, 18.8],
  [17.2, 17.3, 16, 16.2],
  [16.2, 17.5, 16.1, 17.3],
  [17.3, 17.4, 14.8, 16.3],
  [16.3, 18.8, 16.2, 18.7],
  [18.7, 19, 18.3, 18.5],
  [18.5, 18.6, 17.6, 17.9],
];

const ATR1 = (n: number) => new Array(n).fill(1);
function run(rows: Row[], ctx: Parameters<typeof findBreakSignal>[4] = {}, opts: Partial<BreakSignalOpts> = {}) {
  const candles = bars(rows);
  return findBreakSignal(candles, ATR1(candles.length), findSwings(candles, 1, 'internal'), { ...OPTS, ...opts }, ctx);
}
const mirror = (rows: Row[]): Row[] => rows.map(([o, h, l, c, v]) => [-o, -l, -h, -c, v]);

test('bullish break after a liquidity sweep and displacement', () => {
  const s = run(BULL)!;
  expect(s).toMatchObject({
    dir: 'bull', grade: 'B', status: 'active',
    breakTime: 7 * 60_000, breakPrice: 17.5,
    sweep: { time: 6 * 60_000, price: 14.8 },
    entry: { kind: 'FVG', top: 18.3, bottom: 17.4, startTime: 7 * 60_000 },
    tp1: 26, tp2: 30,
  });
  expect(s.stop).toBeCloseTo(14.6, 10);
  expect(s.rr1).toBeCloseTo((26 - 17.85) / (17.85 - 14.6), 6);
  expect(s.rr2).toBeCloseTo((30 - 17.85) / (17.85 - 14.6), 6);
  expect(s.reasons).toEqual(expect.arrayContaining(['снятие ликвидности', 'импульс 2.4 ATR', 'FVG']));
});

test('a gap thinner than 0.1 ATR falls back to the order block for entry', () => {
  const thin = BULL.map((r, i): Row => (i === 8 ? [18.7, 19, 17.45, 18.5] : r));
  expect(run(thin)!.entry).toMatchObject({ kind: 'OB', top: 17.4, bottom: 14.8, startTime: 6 * 60_000 });
});

test('grade A when the higher timeframe trend agrees', () => {
  expect(run(BULL, { htfTrend: 'bull' })!.grade).toBe('A');
  expect(run(BULL, { htfTrend: 'bear' })!.grade).toBe('B');
});

test('sweep inside an HTF order block adds a reason', () => {
  const htfZones: Zone[] = [{ kind: 'OB', dir: 'bull', top: 15.5, bottom: 14.5, startTime: 0, status: 'active' }];
  expect(run(BULL, { htfZones })!.reasons).toContain('зона HTF');
});

test('volume on the displacement candle adds a reason', () => {
  const loud = BULL.map((r, i): Row => (i === 7 ? [r[0], r[1], r[2], r[3], 3] : r));
  expect(run(loud)!.reasons).toContain('объём ×3');
});

test('waiting until price pulls back into the entry zone', () => {
  expect(run(BULL.slice(0, 9))!.status).toBe('waiting');
});

test('bearish break is the mirror image', () => {
  const s = run(mirror(BULL))!;
  expect(s).toMatchObject({ dir: 'bear', breakPrice: -17.5, tp1: -26, tp2: -30, entry: { kind: 'FVG', top: -17.4, bottom: -18.3 } });
  expect(s.stop).toBeCloseTo(-14.6, 10);
});

test('no signal without a liquidity sweep', () => {
  const noSweep = BULL.map((r, i) => (i === 6 ? ([17.3, 17.4, 16.05, 16.3] as Row) : r));
  expect(run(noSweep)).toBeNull();
});

test('no signal when the first target gives less than 1:2', () => {
  const close = BULL.map((r, i) => (i === 3 ? ([17.5, 19.5, 17.2, 18.8] as Row) : r));
  expect(run(close)).toBeNull();
});

test('no signal after a close beyond the stop', () => {
  expect(run([...BULL, [17.9, 18, 14, 14.2]])).toBeNull();
});

test('signal expires after maxAgeBars', () => {
  expect(run(BULL, {}, { maxAgeBars: 1 })).toBeNull();
});

test('no signal without a displacement candle', () => {
  expect(run(BULL, {}, { displacementBodyAtr: 3 })).toBeNull();
});

test('default settings exist', () => {
  expect(DEFAULT_ANALYSIS.breakSignal).toMatchObject({ minRR: 2, maxAgeBars: 20, stopBufferAtr: 0.2 });
});

test('candles without enough history give no signal', () => {
  const few: Candle[] = bars(BULL.slice(0, 3));
  expect(findBreakSignal(few, ATR1(3), [], OPTS, {})).toBeNull();
});
