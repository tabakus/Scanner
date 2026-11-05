import type { Level } from '@sm/shared';
import { mergeStrong, selectLevels } from '../../src/gerchik/selectLevels.ts';

const lvl = (price: number, over: Partial<Level> = {}): Level => ({
  price, side: price > 100 ? 'resistance' : 'support', touches: 2, nearTouches: 0, falseBreaks: 0, strength: 6,
  firstTime: 0, lastTouchTime: 0, compression: false, kind: 'излом', source: '15m', strong: false, round: false, tags: [], ...over,
});

test('two strong and two working per side, nearest first', () => {
  const strong = [101, 103, 105, 99, 97, 95].map((p) => lvl(p, { source: '1d' }));
  const working = [100.5, 100.7, 100.9, 99.5, 99.3, 99.1].map((p) => lvl(p));
  const out = selectLevels(100, 1, strong, working, 0.05);
  expect(out.filter((l) => l.strong).map((l) => l.price)).toEqual([97, 99, 101, 103]);
  expect(out.filter((l) => !l.strong).map((l) => l.price)).toEqual([99.3, 99.5, 100.5, 100.7]);
  expect(out.find((l) => l.price === 101)!.tags[0]).toBe('D');
});

test('4h strong levels are prefixed 4h', () => {
  const [l] = selectLevels(100, 1, [lvl(101, { source: '4h' })], [], 0.05);
  expect(l).toMatchObject({ strong: true });
  expect(l.tags[0]).toBe('4h');
});

test('strong below strength 4 and working below 3 are dropped', () => {
  const out = selectLevels(100, 1, [lvl(101, { source: '1d', strength: 3.9 })], [lvl(99, { strength: 2.9 })], 0.05);
  expect(out).toEqual([]);
});

test('working level further than 6 ATR is dropped', () => {
  const out = selectLevels(100, 1, [], [lvl(106.5), lvl(105.5)], 0.05);
  expect(out.map((l) => l.price)).toEqual([105.5]);
});

test('working level near a strong one is folded into it', () => {
  const out = selectLevels(100, 1, [lvl(101, { source: '1d', touches: 2 })], [lvl(101.03)], 0.05);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ price: 101, strong: true, touches: 3 });
});

test('4h and 1d levels within tolerance merge', () => {
  const d = lvl(101, { source: '1d', touches: 2, falseBreaks: 1, strength: 6 });
  const h = lvl(101.04, { source: '4h', touches: 3, falseBreaks: 1, strength: 5 });
  const other = lvl(103, { source: '4h' });
  const out = mergeStrong([d], [h, other], 0.05);
  expect(out.map((l) => [l.price, l.source])).toEqual([[101, '1d'], [103, '4h']]);
  expect(out[0]).toMatchObject({ touches: 5, falseBreaks: 2, strength: 6.5 });
});

test('a weak or unshown strong level does not hide a working level', () => {
  const weak = selectLevels(100, 1, [lvl(101, { source: '1d', strength: 2.5 })], [lvl(101.02, { strength: 8 })], 0.05);
  expect(weak.map((l) => [l.price, l.strong])).toEqual([[101.02, false]]);
  const third = [101, 101.5, 102].map((p) => lvl(p, { source: '1d' }));
  const out = selectLevels(100, 1, third, [lvl(102.02, { strength: 8 })], 0.05);
  expect(out.some((l) => l.price === 102.02 && !l.strong)).toBe(true);
});

test('strong levels within 3 tolerances are one line', () => {
  const out = selectLevels(100, 1, [lvl(101, { source: '1d', strength: 6 }), lvl(101.1, { source: '4h', strength: 5 })], [], 0.05);
  expect(out.map((l) => l.price)).toEqual([101]);
  const merged = mergeStrong([lvl(101, { source: '1d', strength: 6 })], [lvl(101.12, { source: '4h', strength: 5 })], 0.05);
  expect(merged.map((l) => l.price)).toEqual([101]);
});

test('a working level within 3 tolerances of a shown strong one is folded', () => {
  const out = selectLevels(100, 1, [lvl(101, { source: '1d', touches: 2 })], [lvl(101.12)], 0.05);
  expect(out).toHaveLength(1);
  expect(out[0].touches).toBe(3);
});
