import type { ScreenerRow } from '@sm/shared';
import { filterByVolume, normalizeSymbol, parseMinVolume } from '../src/ui/volumeFilter.ts';

const row = (symbol: string, quoteVolume: number): ScreenerRow => ({ symbol, quoteVolume, price: 1, changePct: 0, volatilityPct: 0, trades: 1 });

test('parses the floor in millions; empty means all coins', () => {
  expect(parseMinVolume('150')).toBe(150);
  expect(parseMinVolume(' 1,5 ')).toBe(1.5);
  expect(parseMinVolume('150 млн')).toBe(150);
  expect(parseMinVolume('')).toBeNull();
  expect(parseMinVolume('   ')).toBeNull();
  expect(parseMinVolume('abc')).toBeUndefined();
  expect(parseMinVolume('-5')).toBeUndefined();
});

test('keeps rows from the floor, order unchanged; null or 0 keeps all', () => {
  const rows = [row('BTCUSDT', 900e6), row('LOWUSDT', 20e6), row('EDGEUSDT', 150e6)];
  expect(filterByVolume(rows, 150).map((r) => r.symbol)).toEqual(['BTCUSDT', 'EDGEUSDT']);
  expect(filterByVolume(rows, null)).toHaveLength(3);
  expect(filterByVolume(rows, 0)).toHaveLength(3);
});

test('typed pair becomes a USDT symbol', () => {
  expect(normalizeSymbol('btc')).toBe('BTCUSDT');
  expect(normalizeSymbol('eth/usdt')).toBe('ETHUSDT');
  expect(normalizeSymbol(' sol-usdt ')).toBe('SOLUSDT');
  expect(normalizeSymbol('1000pepe')).toBe('1000PEPEUSDT');
  expect(normalizeSymbol('')).toBe('');
});
