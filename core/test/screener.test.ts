import { readFileSync } from 'node:fs';
import type { Candle, Markup, ScreenerRow } from '@sm/shared';
import { aggregate, computeMetrics, detectSetups, percentileRanks, scoreUniverse } from '../src/screener.ts';
import { bars } from './helpers.ts';

const MIN = 60_000;
const real = (name: string): Candle[] => JSON.parse(readFileSync(new URL(`./fixtures/real/${name}`, import.meta.url), 'utf8'));

/** n closed 1m candles, flat at 100 with volume 1, ending at `end` (exclusive). */
function minutes(n: number, end = 1440 * MIN): Candle[] {
  return bars(Array.from({ length: n }, () => [100, 100.5, 99.5, 100] as [number, number, number, number]), MIN)
    .map((c, i) => ({ ...c, time: end - (n - i) * MIN }));
}
const M15 = real('BTCUSDT-15m.json');

function row(over: Partial<ScreenerRow>): ScreenerRow {
  return {
    symbol: 'X', status: 'ready', score: null, inPlay: false, price: 1, rvol15: 1, chg1h: 0, atrPct5m: 1,
    oiChg15: 0, oiChg1h: 0, funding: 0, level: null, setups: [], ...over,
  };
}

test('aggregate builds 5m candles', () => {
  const m = bars([[1, 2, 0.5, 1.5, 1], [1.5, 3, 1, 2, 2], [2, 2.5, 1.5, 2.2, 3], [2.2, 2.4, 2, 2.1, 1], [2.1, 2.2, 1.8, 1.9, 1],
    [1.9, 2, 1.7, 1.8, 1], [1.8, 1.9, 1.6, 1.7, 1]], MIN);
  m[6] = { ...m[6], closed: false };
  const out = aggregate(m, 5 * MIN);
  expect(out[0]).toEqual({ time: 0, open: 1, high: 3, low: 0.5, close: 1.9, volume: 8, closed: true });
  expect(out[1]).toMatchObject({ time: 5 * MIN, open: 1.9, close: 1.7, volume: 2, closed: false });
});

test('not enough history is loading', () => {
  const r = computeMetrics({ symbol: 'X', m1: minutes(100), m15: M15, oi: [], funding: null });
  expect(r).toMatchObject({ status: 'loading', score: null, setups: [] });
});

test('rvol15 compares the last 15 minutes with the 24h average', () => {
  const m1 = minutes(1440).map((c, i) => (i >= 1425 ? { ...c, volume: 4 } : c));
  const r = computeMetrics({ symbol: 'X', m1, m15: M15, oi: [], funding: null });
  expect(r.status).toBe('ready');
  expect(r.rvol15).toBeCloseTo(60 / (1485 / 96), 6);
});

test('chg1h from the close 60 minutes ago', () => {
  const m1 = minutes(1440).map((c, i) => (i === 1439 ? { ...c, close: 110 } : c));
  expect(computeMetrics({ symbol: 'X', m1, m15: M15, oi: [], funding: null }).chg1h).toBeCloseTo(0.1, 10);
});

test('oi changes from samples 15 and 60 minutes back', () => {
  const end = 1440 * MIN;
  const oi = [{ time: end - 60 * MIN, value: 100 }, { time: end - 15 * MIN, value: 110 }, { time: end, value: 121 }];
  const r = computeMetrics({ symbol: 'X', m1: minutes(1440), m15: M15, oi, funding: 0.0003 });
  expect(r.oiChg15).toBeCloseTo(0.1, 10);
  expect(r.oiChg1h).toBeCloseTo(0.21, 10);
  expect(r.funding).toBe(0.0003);
  expect(computeMetrics({ symbol: 'X', m1: minutes(1440), m15: M15, oi: [], funding: null }).oiChg1h).toBeNull();
});

test('level and setups come from the 15m analysis', () => {
  const r = computeMetrics({ symbol: 'X', m1: minutes(1440), m15: M15, oi: [], funding: null });
  expect(r.level === null || (r.level.distAtr >= 0 && typeof r.level.squeeze === 'boolean')).toBe(true);
  expect(Array.isArray(r.setups)).toBe(true);
});

test('percentileRanks', () => {
  expect(percentileRanks([1, 2, 3])).toEqual([0, 0.5, 1]);
  expect(percentileRanks([5, 5])).toEqual([0.5, 0.5]);
  expect(percentileRanks([7])).toEqual([1]);
  expect(percentileRanks([null, 2])).toEqual([0, 1]);
});

test('scoreUniverse weights components and flags in-play', () => {
  const best = row({ symbol: 'A', rvol15: 5, atrPct5m: 3, chg1h: 0.05, oiChg15: 0.1, oiChg1h: 0.2, funding: 0.001,
    level: { price: 1, side: 'resistance', distAtr: 0.1, squeeze: false, tags: [] } });
  const worst = row({ symbol: 'B', rvol15: 0.5, atrPct5m: 0.5, chg1h: 0, oiChg15: 0, oiChg1h: 0, funding: 0,
    level: { price: 1, side: 'resistance', distAtr: 3, squeeze: false, tags: [] } });
  const [a, b] = scoreUniverse([best, worst]);
  expect(a).toMatchObject({ score: 100, inPlay: true });
  expect(b).toMatchObject({ score: 0, inPlay: false });
});

test('missing OI counts as zero percentile', () => {
  const full = row({ symbol: 'A', oiChg15: 0.1, oiChg1h: 0.1, funding: 0.001 });
  const none = row({ symbol: 'B', oiChg15: null, oiChg1h: null, funding: null });
  const [a, b] = scoreUniverse([full, none]);
  expect(a.score! - b.score!).toBeCloseTo(20, 6);
});

test('squeeze adds 0.15 to the level component, capped at 1', () => {
  const lvl = (distAtr: number, squeeze: boolean) => ({ price: 1, side: 'resistance' as const, distAtr, squeeze, tags: [] });
  const [a, b] = scoreUniverse([row({ symbol: 'A', level: lvl(1, true) }), row({ symbol: 'B', level: lvl(0.5, false) })]);
  // Level percentiles: A 0 (+0.15), B 1 (capped). Other components tie at 0.5.
  expect(a.score).toBeCloseTo(100 * (0.75 * 0.5 + 0.25 * 0.15), 6);
  expect(b.score).toBeCloseTo(100 * (0.75 * 0.5 + 0.25 * 1), 6);
});

test('loading rows keep a null score', () => {
  expect(scoreUniverse([row({ status: 'loading' })])[0].score).toBeNull();
});

const markup = (over: Partial<Markup>): Markup => ({
  swings: [], breaks: [], orderBlocks: [], fvgs: [], liquidity: [], levels: [], fib: null, ...over,
});

test('detectSetups flags squeezes and structure-break signals', () => {
  const m = markup({
    levels: [
      { price: 10, side: 'resistance', touches: 3, strength: 8, firstTime: 0, lastTouchTime: 5, compression: true, tags: [] },
      { price: 5, side: 'support', touches: 3, strength: 8, firstTime: 0, lastTouchTime: 5, compression: false, tags: [] },
    ],
    signal: {
      dir: 'bear', grade: 'A', status: 'waiting', breakTime: 9, breakPrice: 8, sweep: { time: 7, price: 11 },
      entry: { kind: 'FVG', top: 9, bottom: 8.5, startTime: 8 }, stop: 11.2, tp1: 4, tp2: 3, rr1: 2, rr2: 3, reasons: [],
    },
  });
  expect(detectSetups([], m, '15m')).toEqual([
    { kind: 'squeeze', tf: '15m', dir: 'bull', price: 10, time: 5 },
    { kind: 'break', tf: '15m', dir: 'bear', grade: 'A', price: 8, time: 9 },
  ]);
});

test('detectSetups keeps one badge per kind, timeframe and direction', () => {
  const lvl = (price: number) => ({
    price, side: 'resistance' as const, touches: 3, strength: 8, firstTime: 0, lastTouchTime: price, compression: true, tags: [],
  });
  expect(detectSetups([], markup({ levels: [lvl(10), lvl(12)] }), '15m')).toEqual([
    { kind: 'squeeze', tf: '15m', dir: 'bull', price: 12, time: 12 },
  ]);
});

test('detectSetups flags a fresh volume breakout of a tested level', () => {
  // Resistance ~10 touched by three swing highs (3 lower bars each side), then a 3× volume close above it.
  type R = [number, number, number, number, number];
  const q: R = [9, 9.5, 8.5, 9, 1];
  const peak = (h: number): R => [9.2, h, 9, 9.3, 1];
  const rows: R[] = [...Array<R>(20).fill(q), peak(10), q, q, q, peak(10.02), q, q, q, peak(9.98), q, q, q, [9.5, 11, 9.4, 10.9, 3]];
  const candles = bars(rows, 15 * MIN);
  const setups = detectSetups(candles, markup({}), '15m');
  expect(setups).toEqual([expect.objectContaining({ kind: 'breakout', dir: 'bull', tf: '15m' })]);
});

test('detectSetups can be limited to some kinds (squeezes only on 5m)', () => {
  const m = markup({
    levels: [{ price: 10, side: 'resistance', touches: 3, strength: 8, firstTime: 0, lastTouchTime: 5, compression: true, tags: [] }],
    signal: {
      dir: 'bear', grade: 'A', status: 'waiting', breakTime: 9, breakPrice: 8, sweep: { time: 7, price: 11 },
      entry: { kind: 'FVG', top: 9, bottom: 8.5, startTime: 8 }, stop: 11.2, tp1: 4, tp2: 3, rr1: 2, rr2: 3, reasons: [],
    },
  });
  expect(detectSetups([], m, '5m', ['squeeze'])).toEqual([{ kind: 'squeeze', tf: '5m', dir: 'bull', price: 10, time: 5 }]);
});

test('computeMetrics analyses 5m candles for squeezes when given', () => {
  const r = computeMetrics({ symbol: 'X', m1: minutes(1440), m15: M15, m5: real('ETHUSDT-5m.json'), oi: [], funding: null });
  expect(r.setups.filter((s) => s.tf === '5m').every((s) => s.kind === 'squeeze')).toBe(true);
});
