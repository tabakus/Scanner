import type { ScreenerRow } from '@sm/shared';

const KEY = 'sm.minVolume';
/** Previous fixed floor of the coin list: the default until the user types another one. */
export const DEFAULT_MIN_VOLUME_M = 150;

/**
 * The minimum 24h turnover typed by the user, in millions of USDT. Empty means no floor (null).
 * Accepts "150", "1.5", "1,5", "150 млн"; anything else that is not a number ≥ 0 is invalid (undefined).
 */
export function parseMinVolume(text: string): number | null | undefined {
  const t = text.trim().toLowerCase().replace(/млн|m|\$/g, '').replace(',', '.').replace(/\s+/g, '');
  if (t === '') return null;
  const v = Number(t);
  return Number.isFinite(v) && v >= 0 ? v : undefined;
}

/** Rows with turnover ≥ the floor (in millions), order kept; null = all rows. */
export function filterByVolume(rows: readonly ScreenerRow[], minM: number | null): ScreenerRow[] {
  if (minM === null || minM <= 0) return [...rows];
  const min = minM * 1e6;
  return rows.filter((r) => r.quoteVolume >= min);
}

/** Saved floor: a number, null for "all coins", default when nothing is saved. */
export function loadMinVolume(): number | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return DEFAULT_MIN_VOLUME_M;
    const v = JSON.parse(raw);
    return v === null || (typeof v === 'number' && v >= 0) ? v : DEFAULT_MIN_VOLUME_M;
  } catch {
    return DEFAULT_MIN_VOLUME_M;
  }
}

export function saveMinVolume(minM: number | null): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(minM));
  } catch {
    /* storage unavailable */
  }
}

/** A typed pair as a symbol of the list: "btc", "BTC/USDT", "btc-usdt" → "BTCUSDT". */
export function normalizeSymbol(text: string): string {
  const s = text.trim().toUpperCase().replace(/[\s/\-_.:]/g, '');
  if (!s) return '';
  return s.endsWith('USDT') ? s : `${s}USDT`;
}
