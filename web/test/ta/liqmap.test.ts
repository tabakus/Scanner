import { LiqMap } from '../../src/ta/liqmap.ts';

const bar = (o: number, h: number, l: number, c: number) => ({ open: o, high: h, low: l, close: c });

test('new open interest puts long liquidations below and short ones above, by leverage', () => {
  const m = new LiqMap();
  m.step(bar(100, 100, 100, 100), 1000);
  m.step(bar(100, 100, 100, 100), 1100);
  const t = m.totals(50, 200);
  expect(t.longs).toBeCloseTo(100, 6);
  expect(t.shorts).toBeCloseTo(100, 6);
  // 10x long: 100 · (1 − 0.1 + 0.005) = 90.5 → 30% of the new interest.
  expect(m.totals(90, 91).longs).toBeCloseTo(30, 6);
  // 100x short: 100 · (1 + 0.01 − 0.005) = 100.5 → 15%.
  expect(m.totals(100.3, 100.7).shorts).toBeCloseTo(15, 6);
});

test('a candle through the levels liquidates them', () => {
  const m = new LiqMap();
  m.step(bar(100, 100, 100, 100), 1000);
  m.step(bar(100, 100, 100, 100), 1100);
  // Low 95 takes the 100x, 50x and 25x longs (99.5, 98.5, 96.5); the 10x at 90.5 stays.
  m.step(bar(100, 100, 95, 97), 1100);
  expect(m.totals(0, 1e9).longs).toBeCloseTo(30, 6);
  expect(m.totals(0, 1e9).shorts).toBeCloseTo(100, 6);
});

test('falling open interest closes positions proportionally', () => {
  const m = new LiqMap();
  m.step(bar(100, 100, 100, 100), 1000);
  m.step(bar(100, 100, 100, 100), 1100);
  m.step(bar(100, 100, 100, 100), 550);
  expect(m.totals(0, 1e9).longs).toBeCloseTo(50, 6);
});

test('clusters: the heaviest bands on each side', () => {
  const m = new LiqMap();
  m.step(bar(100, 100, 100, 100), 1000);
  m.step(bar(100, 100, 100, 100), 1100);
  const c = m.clusters(100, 0.2, 0.01);
  expect(c.above[0]!.qty).toBeCloseTo(30, 6); // 25x shorts at 103.5 are the biggest single band above (tied with 10x)
  expect(c.below[0]!.price).toBeLessThan(100);
});
