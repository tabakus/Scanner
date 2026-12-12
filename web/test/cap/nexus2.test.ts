import type { Candle } from '@sm/shared';
import { computeNexus2, DEFAULTS2, hb } from '../../src/cap/nexus2.ts';

const H = 3_600_000;
/** Hourly bars whose close walks through `points` one unit per bar; wicks 0.1 beyond the body. */
function walk(points: number[], volume: (i: number, price: number) => number = () => 100): Candle[] {
  const closes: number[] = [points[0]!];
  for (let k = 1; k < points.length; k++) {
    const [a, b] = [points[k - 1]!, points[k]!];
    const n = Math.round(Math.abs(b - a));
    for (let s = 1; s <= n; s++) closes.push(a + ((b - a) * s) / n);
  }
  return closes.map((c, i) => {
    const o = i ? closes[i - 1]! : c;
    return { time: i * H, open: o, high: Math.max(o, c) + 0.1, low: Math.min(o, c) - 0.1, close: c, volume: volume(i, c), closed: true };
  });
}
const bar = (i: number, o: number, h: number, l: number, c: number): Candle => ({ time: i * H, open: o, high: h, low: l, close: c, volume: 1, closed: true });
const flat = (n: number, p = 100): Candle[] => Array.from({ length: n }, (_, k) => bar(k, p, p, p, p));

test('hours to bars: at least two', () => {
  expect(hb(24, H)).toBe(24);
  expect(hb(12, 24 * H)).toBe(2);
});

test('grid: a dump to a new 24h low closing green gives a long grid with adds, stop and trailing', () => {
  const c = [...flat(30), bar(30, 76, 77, 75, 79)];
  const r = computeNexus2(c, H);
  expect(r.grids).toHaveLength(1);
  const g = r.grids[0]!;
  expect(g).toMatchObject({ index: 30, short: false, price: 79, to: 42 });
  expect(g.move).toBeCloseTo(25, 9);
  expect(g.adds.map((x) => +x.toFixed(4))).toEqual([5, 12, 22, 35, 55].map((p) => +(79 * (1 - p / 100)).toFixed(4)));
  expect(g.stop).toBeCloseTo(79 * 0.4, 9);
  expect(g.trail).toBeCloseTo(79 * 1.02, 9);
});

test('grid: a pump of 25% to a new high closing red gives a short grid', () => {
  const c = [...flat(30), bar(30, 126, 130, 120, 121)];
  const g = computeNexus2(c, H).grids[0]!;
  expect(g.short).toBe(true);
  expect(g.move).toBeCloseTo(30, 9);
  expect(g.stop).toBeCloseTo(121 * 1.6, 9);
});

test('capitulation: limit 25% under the dump close for 24h, then target +9% and stop −15%', () => {
  const c = [...flat(30), bar(30, 76, 77, 75, 79), bar(31, 79, 79, 70, 70), bar(32, 70, 70, 58, 60)];
  const r = computeNexus2(c, H);
  expect(r.limits[0]).toMatchObject({ from: 30, to: 54, price: 79 * 0.75 });
  const e = r.entries[0]!;
  expect(e.index).toBe(32);
  expect(e.price).toBeCloseTo(59.25, 9);
  expect(e.tp).toBeCloseTo(59.25 * 1.09, 9);
  expect(e.sl).toBeCloseTo(59.25 * 0.85, 9);
});

/** Five waves down 100→80→90→65→75→55, wave 1 up to 80 on high volume, A to 66, B to 74, C to 68, break of B. */
const PATH = [100, 80, 90, 65, 75, 55, 80, 66, 74, 68, 76];
const wavesSeries = () => {
  const c = walk(PATH);
  // Wave (1) up (from the low at 55 to 80) on double volume.
  const i55 = c.findIndex((x) => x.close === 55);
  const i80 = c.findIndex((x, i) => i > i55 && x.close === 80);
  return c.map((x, i) => (i > i55 && i <= i80 ? { ...x, volume: 200 } : x));
};

test('waves v2: five waves down, wave 1 up, ABC, long on the break of B with the stop under C and a 3R target', () => {
  const c = wavesSeries();
  const r = computeNexus2(c, H);
  expect(r.waves).toHaveLength(1);
  const w = r.waves[0]!;
  expect(c[w.index]!.close).toBeGreaterThan(74.1);
  expect(c[w.index - 1]!.close).toBeLessThanOrEqual(74.1);
  expect(w.pivots.map((p) => Math.round(p.price))).toEqual([100, 80, 90, 65, 75, 55, 80, 66, 74]);
  expect(w.c.price).toBeCloseTo(67.9, 9);
  expect(w.stop).toBeCloseTo(67.9 * 0.997, 9);
  expect(w.target).toBeCloseTo(c[w.index]!.close + 3 * (c[w.index]!.close - w.stop), 9);
  expect(w.retr).toBeCloseTo((80.1 - 67.9) / (80.1 - 54.9), 9);
});

test('waves v2: without more volume in wave 1 than in wave 5 there is no signal', () => {
  expect(computeNexus2(walk(PATH), H).waves).toEqual([]);
  expect(computeNexus2(walk(PATH), H, { ...DEFAULTS2, fVol: false }).waves).toHaveLength(1);
});
