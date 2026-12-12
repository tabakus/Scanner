import type { ScreenerRow } from '@sm/shared';

export type GridSort = 'gainers' | 'losers' | 'trades' | 'volume';

export const GRID_SORTS: { id: GridSort; label: string }[] = [
  { id: 'gainers', label: 'Топ роста' },
  { id: 'losers', label: 'Топ падения' },
  { id: 'trades', label: 'Сделки' },
  { id: 'volume', label: 'Объём' },
];

export const GRID_TFS = ['1m', '5m', '7m', '15m', '1h', '4h', '1d'] as const;
export type GridTf = (typeof GRID_TFS)[number];

const VALUE: Record<GridSort, (r: ScreenerRow) => number> = {
  gainers: (r) => -r.changePct,
  losers: (r) => r.changePct,
  trades: (r) => -r.trades,
  volume: (r) => -r.quoteVolume,
};

/** Grid order of the coin list: a new array; ties by symbol. */
export function sortForGrid(rows: readonly ScreenerRow[], sort: GridSort): ScreenerRow[] {
  const v = VALUE[sort];
  return [...rows].sort((a, b) => v(a) - v(b) || a.symbol.localeCompare(b.symbol));
}

export type GridFilter = 'all' | 'watchlist';

export const GRID_FILTERS: { id: GridFilter; label: string; title: string }[] = [
  { id: 'all', label: 'Все', title: 'Все монеты' },
  { id: 'watchlist', label: '★', title: 'Только избранные монеты' },
];

/** Coins a filter keeps, in the original order. */
export function filterRows(
  rows: readonly ScreenerRow[],
  filter: GridFilter,
  watchlist: ReadonlySet<string>,
): ScreenerRow[] {
  if (filter === 'watchlist') return rows.filter((r) => watchlist.has(r.symbol));
  return [...rows];
}
