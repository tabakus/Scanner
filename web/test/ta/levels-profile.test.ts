import { expect, test } from 'vitest';
import { analyze as levels } from '../../src/ta/levels.ts';
import { analyze as profile } from '../../src/ta/profile.ts';
import { fromCloses, input, legs, line } from './helpers.ts';

const range = legs(line(100, 120, 16), line(120, 105, 16), line(105, 120, 16), line(120, 105, 16), line(105, 120, 16), line(120, 110, 11));

test('a price touched three times is a stronger level than one touched once', () => {
  const v = levels(input(fromCloses(range)));
  const at = (p: number) => v.zones.filter((z) => z.kind === 'level' && z.from <= p && z.to >= p);
  const top = at(120.2)[0]!;
  const bottom = at(99.8)[0]!;
  expect(top.weight).toBeGreaterThan(bottom.weight);
  expect(top.label).toContain('3');
});

test('a swing of the higher timeframe is a historical level', () => {
  const higher = fromCloses(legs(line(100, 115, 16), line(115, 100, 16), line(100, 110, 11)));
  const v = levels(input(fromCloses(range), higher));
  expect(v.zones.some((z) => z.kind === 'history' && z.from <= 115.2 && z.to >= 115.2)).toBe(true);
});

test('a round number near the price is a weak level', () => {
  const v = levels(input(fromCloses(range)));
  const r = v.zones.filter((z) => z.kind === 'round');
  expect(r.length).toBeGreaterThan(0);
  expect(r.every((z) => z.weight < 0.3)).toBe(true);
});

test('point of control sits where most volume traded; price above value is bullish', () => {
  const closes = [...Array(50).fill(100), ...line(100, 150, 50)];
  const c = fromCloses(closes, { volume: (i) => (i < 50 ? 1000 : 10), wick: 0.5 });
  const v = profile(input(c));
  const poc = v.zones.find((z) => z.kind === 'poc')!;
  expect((poc.from + poc.to) / 2).toBeGreaterThan(98);
  expect((poc.from + poc.to) / 2).toBeLessThan(103);
  // Value area edges are narrow zones, so they do not swallow other zones when merged.
  const vah = v.zones.find((z) => z.kind === 'value' && z.label.includes('VAH'))!;
  const val = v.zones.find((z) => z.kind === 'value' && z.label.includes('VAL'))!;
  expect(val.to).toBeLessThanOrEqual(poc.to);
  expect(vah.from).toBeGreaterThanOrEqual(poc.from);
  expect(v.bias).toBeGreaterThan(0);
});
