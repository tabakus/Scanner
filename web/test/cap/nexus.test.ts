import type { Candle } from '@sm/shared';
import { breadth, breadthAt, computeNexus, DEFAULTS, drawdowns, hours } from '../../src/cap/nexus.ts';

const H = 3_600_000;
const bar = (i: number, o: number, h: number, l: number, c: number): Candle => ({ time: i * H, open: o, high: h, low: l, close: c, volume: 1, closed: true });
const flat = (n: number, p = 100, from = 0): Candle[] => Array.from({ length: n }, (_, k) => bar(from + k, p, p, p, p));

test('hours: a day of the chart timeframe in bars, at least one', () => {
  expect(hours(24, H)).toBe(24);
  expect(hours(24, 15 * 60_000)).toBe(96);
  expect(hours(24, 7 * 24 * H)).toBe(1);
});

test('drawdowns: close against the 24h high, in percent', () => {
  const c = [...flat(23), bar(23, 100, 100, 80, 80)];
  expect(drawdowns(c).get(23 * H)).toBeCloseTo(-20, 9);
});

test('breadth: share of alts down 10%+ and 20%+, only with 12 or more alts', () => {
  const t = 5 * H;
  const alts = Array.from({ length: 12 }, (_, k) => new Map([[t, k < 6 ? -25 : k < 9 ? -12 : -1]]));
  const b = breadth(alts).get(t)!;
  expect(b).toEqual({ b10: 75, b20: 50, n: 12 });
  expect(breadth(alts.slice(0, 11)).get(t)).toEqual({ b10: null, b20: null, n: 11 });
});

test('breadthAt: the last closed hour inside the chart bar, never a later one', () => {
  const m = new Map([[9 * H, { b10: 1, b20: 0, n: 12 }], [10 * H, { b10: 2, b20: 0, n: 12 }]]);
  expect(breadthAt(m, 10 * H + 15 * 60_000, 15 * 60_000)).toEqual({ b10: 1, b20: 0, n: 12 });
  expect(breadthAt(m, 10 * H + 45 * 60_000, 15 * 60_000)).toEqual({ b10: 2, b20: 0, n: 12 });
  expect(breadthAt(m, 10 * H, H)).toEqual({ b10: 2, b20: 0, n: 12 });
});

/** 30 flat hours, a dump to 75 (−25%) closing green at the low of the day, then a drop to the limit. */
function dumpSeries(): Candle[] {
  return [
    ...flat(30),
    bar(30, 76, 77, 75, 76.5), // signal: new 24h low, green, fall 25%
    bar(31, 76.5, 77, 60, 62), // touches the limit 76.5 × 0.75 = 57.375? no: low 60
    bar(32, 62, 63, 57, 58), // low 57 ≤ 57.375 → entry
    ...flat(5, 58, 33),
  ];
}

test('coin capitulation: limit after a dump in a panicking market, then the long when it fills', () => {
  const c = dumpSeries();
  const panic = () => ({ b10: 40, b20: 0, n: 30 });
  const r = computeNexus(c, H, panic, DEFAULTS);
  expect(r.limits).toHaveLength(1);
  expect(r.limits[0]).toMatchObject({ from: 30, to: 54, price: 76.5 * 0.75, panic: true });
  expect(r.entries).toHaveLength(1);
  const e = r.entries[0]!;
  expect(e.index).toBe(32);
  expect(e.price).toBeCloseTo(57.375, 9);
  expect(e.tp).toBeCloseTo(57.375 * 1.2, 9);
  expect(e.sl).toBeCloseTo(57.375 * 0.75, 9);
  expect(e.to).toBe(32 + 48);
});

test('without a panicking market the dump is not shown (unless raw signals are on)', () => {
  const calm = () => ({ b10: 5, b20: 0, n: 30 });
  expect(computeNexus(dumpSeries(), H, calm, DEFAULTS).limits).toEqual([]);
  const raw = computeNexus(dumpSeries(), H, calm, { ...DEFAULTS, showRaw: true });
  expect(raw.limits[0]!.panic).toBe(false);
  expect(raw.entries[0]!.panic).toBe(false);
});

test('market capitulation: one event per 72h, a long on a coin down 30%+ within 3h of it', () => {
  const c = [...flat(30), bar(30, 100, 100, 65, 66), bar(31, 66, 67, 64, 65), ...flat(4, 65, 32)];
  const crash = (t: number) => ({ b10: 80, b20: t >= 30 * H ? 50 : 0, n: 30 });
  const r = computeNexus(c, H, crash, DEFAULTS);
  // The long replaces the market label on the same bar, as in the original.
  expect(r.marketEvents).toEqual([]);
  expect(r.marketLongs).toEqual([{ index: 30, price: 66, to: 54, dd: expect.closeTo(-34, 9) }]);
  expect(r.panicBars).toEqual([[30, 35]]);
});
