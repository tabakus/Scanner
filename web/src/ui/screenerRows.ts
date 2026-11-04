import type { ScreenerRow } from '@sm/shared';

export type ScreenerTab = 'watchlist' | 'all';
export type SortKey = 'symbol' | 'quoteVolume' | 'changePct' | 'volatilityPct' | 'trades';
export interface SortOrder {
  key: SortKey;
  desc: boolean;
}

export const DEFAULT_SORT: SortOrder = { key: 'quoteVolume', desc: true };
export const SORT_KEYS: readonly SortKey[] = ['symbol', 'quoteVolume', 'changePct', 'volatilityPct', 'trades'];

/** Rows of a tab, sorted by the key. */
export function visibleRows(
  rows: readonly ScreenerRow[],
  tab: ScreenerTab,
  watchlist: ReadonlySet<string>,
  sort: SortOrder,
): ScreenerRow[] {
  const inTab = rows.filter((r) => tab === 'all' || watchlist.has(r.symbol));
  return inTab.sort((a, b) => {
    const [va, vb] = [a[sort.key], b[sort.key]];
    const cmp = typeof va === 'string' ? va.localeCompare(vb as string) : va - (vb as number);
    return sort.desc ? -cmp : cmp;
  });
}

/** Signed percent: +2.5%, −1.2%. */
export function fmtPct(v: number, signed = true): string {
  const s = Math.abs(v).toFixed(1) + '%';
  return signed ? (v > 0 ? '+' : v < 0 ? '−' : '') + s : s;
}

/** Compact count or amount: 950, 12.3K, 4.5M, 1.2B. */
export function fmtCompact(v: number): string {
  for (const [div, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) {
    if (Math.abs(v) >= div) return `${(v / div).toFixed(v / div >= 100 ? 0 : 1)}${unit}`;
  }
  return String(Math.round(v));
}
