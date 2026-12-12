import { expect, test } from 'vitest';
import { analyze as trend } from '../../src/ta/trend.ts';
import { analyze as volume } from '../../src/ta/volume.ts';
import { fromCloses, input, line } from './helpers.ts';

test('a steady rise is an up trend, a steady fall a down trend', () => {
  const up = fromCloses(line(100, 160, 300));
  expect(trend(input(up)).bias).toBeGreaterThan(0.5);
  const dn = fromCloses(line(160, 100, 300));
  expect(trend(input(dn)).bias).toBeLessThan(-0.5);
});

test('a choppy range has almost no trend', () => {
  const chop = fromCloses(Array.from({ length: 300 }, (_, i) => [100, 101, 100, 99][i % 4]!));
  expect(Math.abs(trend(input(chop)).bias)).toBeLessThan(0.2);
});

test('a rise on fading volume is weaker than on rising volume', () => {
  const closes = line(100, 130, 120);
  const fading = volume(input(fromCloses(closes, { volume: (i) => 1000 - i * 8 })));
  const rising = volume(input(fromCloses(closes, { volume: (i) => 100 + i * 8 })));
  expect(fading.bias).toBeLessThan(rising.bias);
  expect(rising.bias).toBeGreaterThan(0);
});

test('buyers dominating the tape push the volume bias up', () => {
  expect(volume(input(fromCloses(Array(60).fill(100), { buy: 0.8 }))).bias).toBeGreaterThan(0);
});
