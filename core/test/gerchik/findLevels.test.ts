import type { Level } from '@sm/shared';
import { clusterLevels, findGerchikLevels, isRound, levelStrength, type GerchikOpts } from '../../src/gerchik/findLevels.ts';
import { bars, hl } from '../helpers.ts';

const OPTS: GerchikOpts = { tolPct: 0.05, fractalN: 2, breakAwayAtr: 1.5, paranormalAtr: 2, nearMult: 3, atrPeriod: 3 };
const kinds = (l: Level) => [l.kind, ...l.tags];
const near = (levels: Level[], price: number) => levels.filter((l) => Math.abs(l.price - price) <= price * 0.001);

const REVERSAL: Array<[number, number]> = [
  [104, 102], [106, 104], [108, 106], [110, 108], [108, 106], [106, 104], [104, 102], [102, 100], [103, 101],
];

test('trend reversal level after a 1.5 ATR move', () => {
  const [l] = near(findGerchikLevels(hl(REVERSAL), '1h', OPTS).live, 110);
  expect(l).toMatchObject({ price: 110, side: 'resistance', kind: 'излом', source: '1h', strong: false });
});

test('move under 1.5 ATR is not a reversal', () => {
  const c = hl([[106, 100], [107, 101], [108, 102], [110, 104], [109, 103], [108, 102], [109, 103], [110.5, 104]]);
  expect(near(findGerchikLevels(c, '1h', OPTS).live, 110)).toEqual([]);
});

test('historical level needs two key points at one price; merged candidates keep the strongest kind', () => {
  const c = hl([[96, 94], [98, 96], [100, 98], [98, 96], [96, 94], [97, 95], [98, 96], [100, 98], [98, 96], [96, 94], [95, 93]]);
  const [l] = near(findGerchikLevels(c, '1h', OPTS).live, 100);
  expect(l.kind).toBe('излом');
  expect(l.tags).toContain('исторический');
});

test('limit level needs three hits in a row without a breach', () => {
  const c = hl([[96, 94], [98, 96], [100, 98], [99.98, 98], [100.02, 98.5], [99, 97], [98, 96]]);
  const [l] = near(findGerchikLevels(c, '1h', OPTS).live, 100);
  expect(kinds(l)).toContain('лимитный');
});

test('a breach beyond tolerance cancels a limit level', () => {
  const c = hl([[96, 94], [98, 96], [100, 98], [100.2, 98], [100, 98.5], [99, 97], [98, 96]]);
  const all = findGerchikLevels(c, '1h', OPTS).live;
  expect(all.some((l) => kinds(l).includes('лимитный'))).toBe(false);
});

const PARANORMAL: Array<[number, number]> = [
  [101, 100], [101, 100], [101, 100], [101, 100], [101, 100], [106, 100], [105, 103], [104, 102], [104, 102],
];

test('paranormal candle levels need confirmation', () => {
  const confirmed = findGerchikLevels(hl([...PARANORMAL, [105.98, 103], [104, 102]]), '1h', OPTS).live;
  expect(near(confirmed, 106).some((l) => kinds(l).includes('паранормальный'))).toBe(true);
  const unconfirmed = findGerchikLevels(hl([...PARANORMAL, [104, 102], [104, 102]]), '1h', OPTS).live;
  expect(unconfirmed.some((l) => kinds(l).includes('паранормальный') && Math.abs(l.price - 106) < 0.1)).toBe(false);
});

test('broken level that holds from the other side becomes mirror and flips side', () => {
  const c = bars([
    [94, 96, 94, 95], [95, 98, 95, 97], [97, 100, 97, 98], [98, 98.5, 96, 96.5], [96.5, 97, 94, 94.5],
    [94.5, 95, 93, 94], [94, 97, 94, 96.5], [96.5, 99, 96, 98.5], [98.5, 103, 98.5, 102.5], [102.5, 104, 102, 103.5],
    [103.5, 104, 100.02, 101], [101, 103, 100.5, 102.5], [102.5, 105, 102, 104.5],
  ]);
  const [l] = near(findGerchikLevels(c, '1h', OPTS).live, 100);
  expect(l.side).toBe('support');
  expect(kinds(l)).toContain('зеркальный');
});

test('broken levels are returned as brokenPrices', () => {
  const c = hl([...REVERSAL, [108, 106], [111, 109], [113, 111]]);
  const r = findGerchikLevels(c, '1h', OPTS);
  expect(near(r.live, 110)).toEqual([]);
  expect(r.brokenPrices).toContain(110);
});

test('strength formula', () => {
  const base = { kind: 'излом' as const, touches: 3, nearTouches: 1, falseBreaks: 2, longTail: true, newExtreme: true };
  expect(levelStrength({ ...base, round: true })).toBe(10);
  expect(levelStrength({ ...base, round: false })).toBeCloseTo(8.75);
  expect(levelStrength({ kind: 'паранормальный', touches: 9, nearTouches: 9, falseBreaks: 9, longTail: false, newExtreme: false, round: false }))
    .toBeCloseTo(2 + 2 + 0.75 + 3);
});

test('round prices', () => {
  const tol = 80_000 * 0.0005;
  for (const p of [80_000, 79_500, 79_750]) expect(isRound(p, tol)).toBe(true);
  expect(isRound(79_630, tol)).toBe(false);
  expect(isRound(0.0025, 0.0025 * 0.0005)).toBe(true);
  expect(isRound(0.00125, 0.00125 * 0.0005)).toBe(true);
  expect(isRound(0.00133, 0.00133 * 0.0005)).toBe(false);
});

test('roundness and tolerance work for sub-cent prices', () => {
  const k = 0.00004512 / 110;
  const c = hl(REVERSAL.map(([h, l]) => [h * k, l * k] as [number, number]));
  const levels = findGerchikLevels(c, '1h', OPTS).live;
  expect(levels.length).toBeGreaterThan(0);
  for (const l of levels) {
    expect(Number.isFinite(l.price)).toBe(true);
    expect(Number.isFinite(l.strength)).toBe(true);
    expect(typeof l.round).toBe('boolean');
  }
});

test('an old broken level does not swallow a fresh reversal at the same price', () => {
  const c = bars([
    [96, 98, 96, 97], [97, 99, 97, 98], [98, 100, 98, 99], [99, 99, 96, 96.5], [96.5, 97, 94, 94.5],   // old peak 100 (idx 2)
    [94.5, 95, 93, 94], [94, 97, 94, 96.5], [96.5, 101, 96.5, 100.8], [100.8, 104, 100.5, 103.5],       // broken by close
    [103.5, 104, 99, 99.2], [99.2, 99.5, 95, 95.5], [95.5, 96, 93, 93.5],                                 // back below: no mirror
    [93.5, 97, 93.5, 96.5], [96.5, 99, 96, 98.5], [98.5, 100.01, 98, 99], [99, 99.2, 96, 96.5],         // fresh peak 100.01 (idx 14)
    [96.5, 97, 94, 94.5], [94.5, 95, 93, 93.5], [93.5, 94.5, 93, 94],
  ]);
  const fresh = near(findGerchikLevels(c, '1h', OPTS).live, 100);
  expect(fresh).toHaveLength(1);
  expect(fresh[0]).toMatchObject({ side: 'resistance', kind: 'излом' });
  expect(fresh[0].firstTime).toBe(c[14].time);
});

test('levels are clustered around the strongest one, not chained', () => {
  const mk = (price: number, strength: number, kind: Level['kind']): Level => ({
    price, side: 'resistance', touches: 1, nearTouches: 0, falseBreaks: 0, strength, firstTime: 0, lastTouchTime: 0,
    compression: false, kind, source: '1h', strong: false, round: false, tags: [],
  });
  const out = clusterLevels([mk(100.045, 4, 'лимитный'), mk(100, 5, 'излом'), mk(100.09, 3, 'исторический')], 0.05);
  expect(out.map((l) => l.price)).toEqual([100, 100.09]);
  expect(out[0].tags).toContain('лимитный');
});

test('a marginal break with an immediate return is not a mirror level', () => {
  const c = bars([
    [94, 96, 94, 95], [95, 98, 95, 97], [97, 100, 97, 98], [98, 98.5, 96, 96.5], [96.5, 97, 94, 94.5],
    [94.5, 95, 93, 94], [94, 97, 94, 96.5], [96.5, 99, 96, 98.5], [98.5, 100.2, 98.5, 100.1], // closes 0.1 above: break
    [100.1, 100.2, 99.98, 100.05], [100.05, 100.15, 99.97, 100.04],                               // never left the zone
  ]);
  const r = findGerchikLevels(c, '1h', OPTS);
  expect(near(r.live, 100).some((l) => kinds(l).includes('зеркальный'))).toBe(false);
  expect(r.brokenPrices).toContain(100);
});

test('roundness tolerance is capped at a 40th of the step', () => {
  expect(isRound(79_630, 80_000 * 0.002)).toBe(false); // 0.2% tolerance would make it round
  expect(isRound(79_990, 80_000 * 0.002)).toBe(true);
});

test('opposite-side levels within the tolerance are one level', () => {
  const mk = (price: number, side: Level['side'], strength: number): Level => ({
    price, side, touches: 1, nearTouches: 0, falseBreaks: 0, strength, firstTime: 0, lastTouchTime: 0,
    compression: false, kind: 'излом', source: '1h', strong: false, round: false, tags: [],
  });
  const out = clusterLevels([mk(100, 'resistance', 5), mk(100.03, 'support', 4)], 0.05);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ price: 100, side: 'resistance' });
});
