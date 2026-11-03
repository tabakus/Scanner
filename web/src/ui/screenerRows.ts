import type { ScreenerRow, Setup } from '@sm/shared';

export type ScreenerTab = 'inPlay' | 'setups' | 'watchlist' | 'all';
export type SortKey = 'score' | 'rvol15' | 'chg1h' | 'oiChg1h' | 'symbol';
export interface SortOrder {
  key: SortKey;
  desc: boolean;
}

/**
 * Rows of a tab: coins with setups first, then by the sort key; loading rows and missing values always last.
 */
export function visibleRows(
  rows: readonly ScreenerRow[],
  tab: ScreenerTab,
  watchlist: ReadonlySet<string>,
  sort: SortOrder,
): ScreenerRow[] {
  const inTab = rows.filter((r) =>
    tab === 'inPlay' ? r.inPlay : tab === 'setups' ? r.setups.length > 0 : tab === 'watchlist' ? watchlist.has(r.symbol) : true);
  const value = (r: ScreenerRow): number | string | null => (sort.key === 'symbol' ? r.symbol : r[sort.key]);
  return inTab.sort((a, b) => {
    const loading = Number(a.status === 'loading') - Number(b.status === 'loading');
    if (loading) return loading;
    const setups = Number(b.setups.length > 0) - Number(a.setups.length > 0);
    if (setups) return setups;
    const [va, vb] = [value(a), value(b)];
    if (va === null || vb === null) return Number(va === null) - Number(vb === null);
    const cmp = typeof va === 'string' ? va.localeCompare(vb as string) : va - (vb as number);
    return sort.desc ? -cmp : cmp;
  });
}

/** Short badge of a setup: △/▽ squeeze, ⇑/⇓ fresh breakout, ▲A/▼B structure break, with the timeframe. */
export function setupBadge(s: Setup): string {
  const up = s.dir === 'bull';
  if (s.kind === 'squeeze') return `${up ? '△' : '▽'}${s.tf}`;
  if (s.kind === 'breakout') return `${up ? '⇑' : '⇓'}${s.tf}`;
  return `${up ? '▲' : '▼'}${s.grade ?? ''} ${s.tf}`;
}

const setupKey = (symbol: string, s: Setup) => `${symbol}|${s.kind}|${s.tf}|${s.dir}|${s.time}`;

/** Symbols that got a setup they did not have in `before` (to flash their rows). */
export function newSetupKeys(before: readonly ScreenerRow[], after: readonly ScreenerRow[]): Set<string> {
  const seen = new Set(before.flatMap((r) => r.setups.map((s) => setupKey(r.symbol, s))));
  const out = new Set<string>();
  for (const r of after) if (r.setups.some((s) => !seen.has(setupKey(r.symbol, s)))) out.add(r.symbol);
  return out;
}
