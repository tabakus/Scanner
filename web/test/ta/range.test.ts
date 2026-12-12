import type { Candle } from '@sm/shared';
import { expectedRange, hourProfile } from '../../src/ta/range.ts';

const H = 3_600_000;
/** Closes alternate ±r (log), so every bar's return has size r. */
function zigzag(n: number, r: number, size: (i: number) => number = () => 1): Candle[] {
  let p = 100;
  return Array.from({ length: n }, (_, i) => {
    const o = p;
    p = p * Math.exp((i % 2 ? -1 : 1) * r * size(i));
    return { time: i * H, open: o, high: Math.max(o, p), low: Math.min(o, p), close: p, volume: 1, closed: true };
  });
}

test('flat volatility: the band grows with the square root of the horizon', () => {
  const c = zigzag(300, 0.01);
  const [a, b] = expectedRange(c, H, [4, 16], { seasonal: false, k68: 1, k95: 1.96 });
  const close = c.at(-1)!.close;
  expect(Math.log(a!.hi68 / close)).toBeCloseTo(0.01 * 2, 3);
  expect(Math.log(b!.hi68 / close)).toBeCloseTo(0.01 * 4, 3);
  expect(Math.log(close / b!.lo68)).toBeCloseTo(0.01 * 4, 3);
  expect(Math.log(b!.hi95 / close)).toBeCloseTo(0.01 * 4 * 1.96, 3);
});

test('hour profile: hours that move twice as much count twice as much', () => {
  // Even hours move 2r, odd hours r.
  const c = zigzag(24 * 20, 0.01, (i) => (i % 2 === 0 ? 2 : 1));
  const prof = hourProfile(c, H)!;
  // Bar i returns are measured at bar i; bar times are i hours, so hour = i % 24.
  expect(prof[0]! / prof[1]!).toBeCloseTo(2, 2);
});

test('the band ahead uses the profile of the hours it covers', () => {
  const c = zigzag(24 * 20, 0.01, (i) => (i % 24 < 12 ? 3 : 1));
  // The last bar is hour 23; the next 4 bars are hours 0–3, the busy half.
  const [busy] = expectedRange(c, H, [4]);
  const [plain] = expectedRange(c, H, [4], { seasonal: false });
  expect(busy!.hi68).toBeGreaterThan(plain!.hi68);
});

test('daily and weekly charts have no hour profile', () => {
  expect(hourProfile(zigzag(300, 0.01), 864e5)).toBeNull();
});
