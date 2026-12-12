import { expect, test } from 'vitest';
import { analyze as structure } from '../../src/ta/structure.ts';
import { analyze as waves } from '../../src/ta/waves.ts';
import { fromCloses, input, legs, line } from './helpers.ts';

const flat = (n: number, p: number) => Array(n).fill(p);

test('higher highs and lows, then a break of the last high, is a BOS up', () => {
  const c = fromCloses(legs(flat(30, 100), line(100, 120, 16), line(120, 110, 16), line(110, 130, 16), line(130, 120, 16), line(120, 140, 16)));
  const v = structure(input(c));
  expect(v.notes.join(' ')).toContain('BOS вверх');
  expect(v.bias).toBeGreaterThan(0);
  // The protected low of the up structure is returned as a level and as the invalidation.
  const z = v.zones.find((x) => x.kind === 'level')!;
  expect(z.from).toBeLessThanOrEqual(119.8);
  expect(z.to).toBeGreaterThanOrEqual(119.8);
  expect(v.invalidation).toBeCloseTo(119.8, 6);
});

test('a break of the last low after a rise is a CHoCH down', () => {
  const c = fromCloses(legs(flat(30, 100), line(100, 130, 16), line(130, 115, 16), line(115, 135, 16), line(135, 110, 21)));
  const v = structure(input(c));
  expect(v.notes.join(' ')).toContain('CHoCH вниз');
  expect(v.bias).toBeLessThan(0);
});

test('a short pullback after an impulse is a correction', () => {
  const v = waves(input(fromCloses(legs(flat(30, 100), line(100, 140, 31), line(140, 125, 11)))));
  expect(v.notes.join(' ')).toContain('коррекция');
  expect(v.bias).toBeGreaterThan(0);
  expect(v.confidence).toBeLessThanOrEqual(0.4);
});
