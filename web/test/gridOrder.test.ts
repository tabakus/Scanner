import type { ScreenerRow } from '@sm/shared';
import { filterRows, GRID_SORTS, GRID_TFS, sortForGrid } from '../src/grid/gridOrder.ts';

const row = (symbol: string, over: Partial<ScreenerRow> = {}): ScreenerRow =>
  ({ symbol, price: 1, quoteVolume: 200e6, changePct: 0, volatilityPct: 5, trades: 1000, ...over });

const ROWS = [
  row('AUSDT', { changePct: 5, trades: 10, quoteVolume: 300e6 }),
  row('BUSDT', { changePct: -8, trades: 30, quoteVolume: 900e6 }),
  row('CUSDT', { changePct: 1, trades: 20, quoteVolume: 160e6 }),
];
const order = (sort: Parameters<typeof sortForGrid>[1], rows = ROWS) => sortForGrid(rows, sort).map((r) => r.symbol);

test('labels and timeframes', () => {
  expect(GRID_SORTS.map((s) => s.label)).toEqual(['Топ роста', 'Топ падения', 'Сделки', 'Объём']);
  expect([...GRID_TFS]).toEqual(['1m', '5m', '7m', '15m', '1h', '4h', '1d']);
});

test('four sorts', () => {
  expect(order('gainers')).toEqual(['AUSDT', 'CUSDT', 'BUSDT']);
  expect(order('losers')).toEqual(['BUSDT', 'CUSDT', 'AUSDT']);
  expect(order('trades')).toEqual(['BUSDT', 'CUSDT', 'AUSDT']);
  expect(order('volume')).toEqual(['BUSDT', 'AUSDT', 'CUSDT']);
});

test('ties go by symbol', () => {
  expect(order('gainers', [row('ZUSDT'), row('AUSDT'), row('MUSDT')])).toEqual(['AUSDT', 'MUSDT', 'ZUSDT']);
});

test('does not mutate the input', () => {
  const rows = [...ROWS];
  sortForGrid(rows, 'volume');
  expect(rows.map((r) => r.symbol)).toEqual(['AUSDT', 'BUSDT', 'CUSDT']);
});

describe('grid filters', () => {
  test('all keeps every coin, star keeps the watchlist', () => {
    expect(filterRows(ROWS, 'all', new Set()).map((r) => r.symbol)).toEqual(['AUSDT', 'BUSDT', 'CUSDT']);
    expect(filterRows(ROWS, 'watchlist', new Set(['CUSDT', 'XUSDT'])).map((r) => r.symbol)).toEqual(['CUSDT']);
  });
});
