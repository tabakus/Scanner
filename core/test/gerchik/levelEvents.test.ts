import { scanLevel, tolOf } from '../../src/gerchik/levelEvents.ts';
import { bars } from '../helpers.ts';

test('tolOf is a percent of the price', () => {
  expect(tolOf(80_000, 0.05)).toBeCloseTo(40);
  expect(tolOf(1, 0.05)).toBeCloseTo(0.0005);
});

test('scanLevel counts touches, near touches and false breaks until the break', () => {
  const c = bars([
    [99, 99.5, 98, 99],      // 0: origin
    [99, 100.03, 98, 99],    // 1: touch
    [99, 99.88, 98, 99],     // 2: near touch (within 3 × 0.05)
    [99, 99.5, 98, 99],      // 3: nothing
    [99, 100.2, 98, 99.9],   // 4: false break
    [99, 100.3, 98, 100.2],  // 5: break by close
    [100, 100.04, 99, 100],  // 6: after the break, ignored
  ]);
  expect(scanLevel(c, 0, 100, 'resistance', 0.05)).toEqual({ touches: [1], nearTouches: [2], falseBreaks: [4], brokenAt: 5 });
});

test('close exactly at tolerance is not a break', () => {
  const c = bars([[99, 99.5, 98, 99], [99, 100.05, 98, 100.05]]);
  expect(scanLevel(c, 0, 100, 'resistance', 0.05)).toEqual({ touches: [1], nearTouches: [], falseBreaks: [], brokenAt: null });
});

test('support mirrors resistance', () => {
  const c = bars([
    [101, 102, 100.5, 101],
    [101, 102, 99.97, 101],  // touch
    [101, 102, 100.12, 101], // near
    [101, 102, 99.8, 100.1], // false break
    [100, 101, 99.7, 99.8],  // break
  ]);
  expect(scanLevel(c, 0, 100, 'support', 0.05)).toEqual({ touches: [1], nearTouches: [2], falseBreaks: [3], brokenAt: 4 });
});

test('a close one tolerance beyond on a tick grid is not a break (float noise)', () => {
  for (const [level, close] of [[0.0002, 0.0002001], [0.06, 0.06003], [0.7, 0.70035], [80_000, 80_040]] as const) {
    const c = bars([[level * 0.99, level * 0.995, level * 0.98, level * 0.99], [level, close, level * 0.99, close]]);
    expect(scanLevel(c, 0, level, 'resistance', tolOf(level, 0.05)).brokenAt).toBeNull();
  }
});
