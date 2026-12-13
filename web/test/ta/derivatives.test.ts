import { expect, test } from 'vitest';
import { analyze } from '../../src/ta/derivatives.ts';
import { fromCloses, line } from './helpers.ts';

const rising = fromCloses(line(100, 110, 80));

test('open interest growing with the price is bullish', () => {
  const v = analyze({ candles: rising, higher: rising, derivatives: { oi: 1, oiChange24h: 0.1, funding: 0.0001, nextFunding: null, lsAccounts: 1 } });
  expect(v.bias).toBeGreaterThan(0);
});

test('hot funding and a crowd in longs lean down', () => {
  const flat = fromCloses(Array(80).fill(100));
  const v = analyze({ candles: flat, higher: flat, derivatives: { oi: 1, oiChange24h: 0, funding: 0.001, nextFunding: null, lsAccounts: 2.5 } });
  expect(v.bias).toBeLessThan(0);
});

test('no derivatives data means no confidence', () => {
  expect(analyze({ candles: rising, higher: rising, derivatives: null }).confidence).toBe(0);
  expect(analyze({ candles: rising, higher: rising, derivatives: { oi: null, oiChange24h: null, funding: null, nextFunding: null, lsAccounts: null } }).confidence).toBe(0);
});
