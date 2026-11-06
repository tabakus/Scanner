import type { ScreenerRow } from '@sm/shared';

export type GridSort = 'gainers' | 'losers' | 'trades' | 'volume' | 'setups';

export const GRID_SORTS: { id: GridSort; label: string }[] = [
  { id: 'gainers', label: 'Топ роста' },
  { id: 'losers', label: 'Топ падения' },
  { id: 'trades', label: 'Сделки' },
  { id: 'volume', label: 'Объём' },
  { id: 'setups', label: 'Сетапы' },
];

export const GRID_TFS = ['1m', '5m', '15m', '1h'] as const;
export type GridTf = (typeof GRID_TFS)[number];

const VALUE: Record<GridSort, (r: ScreenerRow) => number> = {
  gainers: (r) => -r.changePct,
  losers: (r) => r.changePct,
  trades: (r) => -r.trades,
  volume: (r) => -r.quoteVolume,
  setups: (r) => -r.quoteVolume,
};

/** Grid order of the coin list: a new array; ties by symbol. «Сетапы»: coins in `withSetup` first, then by volume. */
export function sortForGrid(rows: readonly ScreenerRow[], sort: GridSort, withSetup: ReadonlySet<string> = new Set()): ScreenerRow[] {
  const v = VALUE[sort];
  const first = (r: ScreenerRow) => (sort === 'setups' && withSetup.has(r.symbol) ? 0 : 1);
  return [...rows].sort((a, b) => first(a) - first(b) || v(a) - v(b) || a.symbol.localeCompare(b.symbol));
}
