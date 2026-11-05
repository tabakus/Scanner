import { breakAway, findKeyPoints } from '../../src/gerchik/keyPoints.ts';
import { hl } from '../helpers.ts';

test('key points need 2 lower highs on each side', () => {
  const c = hl([[101, 99], [102, 99], [105, 100], [103, 99], [102, 98], [101, 97]]);
  expect(findKeyPoints(c, 2).filter((k) => k.kind === 'high').map((k) => [k.index, k.price])).toEqual([[2, 105]]);
});

test('equal neighbouring highs are not key points', () => {
  const c = hl([[101, 99], [102, 99], [105, 100], [105, 99], [102, 98], [101, 97]]);
  expect(findKeyPoints(c, 2).filter((k) => k.kind === 'high')).toEqual([]);
});

test('lows are key points too', () => {
  const c = hl([[105, 101], [104, 100], [103, 95], [104, 99], [105, 100], [106, 101]]);
  expect(findKeyPoints(c, 2).filter((k) => k.kind === 'low').map((k) => [k.index, k.price])).toEqual([[2, 95]]);
});

test('breakAway measures the move before the price returns', () => {
  const c = hl([[105, 104], [108, 106], [110, 107], [107, 104], [104, 100], [106, 102], [110, 106], [104, 90]]);
  const kp = { index: 2, time: c[2].time, price: 110, kind: 'high' as const };
  expect(breakAway(c, kp, 0.05)).toBe(10);
});

test('breakAway runs to the end of data when the price never returns', () => {
  const c = hl([[105, 104], [108, 106], [110, 107], [107, 104], [104, 97]]);
  expect(breakAway(c, { index: 2, time: c[2].time, price: 110, kind: 'high' }, 0.05)).toBe(13);
});
