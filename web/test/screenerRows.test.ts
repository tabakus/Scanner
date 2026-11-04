import type { ScreenerRow } from '@sm/shared';
import { DEFAULT_SORT, fmtCompact, fmtPct, visibleRows } from '../src/ui/screenerRows.ts';

function row(symbol: string, over: Partial<ScreenerRow> = {}): ScreenerRow {
  return { symbol, price: 1, quoteVolume: 200e6, changePct: 0, volatilityPct: 5, trades: 1000, ...over };
}

test('default sort: 24h turnover, biggest first', () => {
  const rows = [row('A', { quoteVolume: 160e6 }), row('B', { quoteVolume: 900e6 }), row('C', { quoteVolume: 300e6 })];
  expect(visibleRows(rows, 'all', new Set(), DEFAULT_SORT).map((r) => r.symbol)).toEqual(['B', 'C', 'A']);
});

test('watchlist tab shows starred symbols', () => {
  const rows = [row('A'), row('B')];
  expect(visibleRows(rows, 'watchlist', new Set(['B']), DEFAULT_SORT).map((r) => r.symbol)).toEqual(['B']);
});

test('sorts by each column both ways', () => {
  const rows = [row('A', { changePct: -2, volatilityPct: 9, trades: 10 }), row('B', { changePct: 5, volatilityPct: 3, trades: 30 })];
  const by = (key: 'changePct' | 'volatilityPct' | 'trades', desc: boolean) =>
    visibleRows(rows, 'all', new Set(), { key, desc }).map((r) => r.symbol);
  expect(by('changePct', true)).toEqual(['B', 'A']);
  expect(by('volatilityPct', true)).toEqual(['A', 'B']);
  expect(by('trades', false)).toEqual(['A', 'B']);
});

test('sorts by symbol ascending', () => {
  const rows = [row('ETHUSDT'), row('BTCUSDT')];
  expect(visibleRows(rows, 'all', new Set(), { key: 'symbol', desc: false }).map((r) => r.symbol)).toEqual(['BTCUSDT', 'ETHUSDT']);
});

test('does not mutate the input', () => {
  const rows = [row('B'), row('A')];
  visibleRows(rows, 'all', new Set(), { key: 'symbol', desc: false });
  expect(rows.map((r) => r.symbol)).toEqual(['B', 'A']);
});

test('formats percents and compact numbers', () => {
  expect(fmtPct(2.456)).toBe('+2.5%');
  expect(fmtPct(-1.2)).toBe('−1.2%');
  expect(fmtPct(0)).toBe('0.0%');
  expect(fmtPct(7.25, false)).toBe('7.3%');
  expect(fmtCompact(950)).toBe('950');
  expect(fmtCompact(12_345)).toBe('12.3K');
  expect(fmtCompact(4_560_000)).toBe('4.6M');
  expect(fmtCompact(152_000_000)).toBe('152M');
  expect(fmtCompact(1_234_000_000)).toBe('1.2B');
});
