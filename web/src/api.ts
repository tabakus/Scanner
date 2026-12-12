import type { Candle, Derivatives, ScreenerRow, Timeframe } from '@sm/shared';

export interface ChartResponse {
  symbol: string;
  tf: Timeframe;
  candles: Candle[];
}

export async function fetchChart(symbol: string, tf: Timeframe): Promise<ChartResponse> {
  const q = new URLSearchParams({ symbol, tf });
  const res = await fetch(`/api/chart?${q}`);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as ChartResponse;
}

export async function fetchScreener(): Promise<ScreenerRow[]> {
  const res = await fetch('/api/screener');
  if (!res.ok) return [];
  return ((await res.json()) as { rows: ScreenerRow[] }).rows;
}

/** History of one grid card (candles only). */
export async function fetchCandles(symbol: string, tf: Timeframe, limit = 300): Promise<Candle[]> {
  const q = new URLSearchParams({ symbol, tf, limit: String(limit) });
  const res = await fetch(`/api/candles?${q}`);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return (body as { candles: Candle[] }).candles;
}

/** Futures positioning of a symbol; null when the server cannot get it. */
export async function fetchDerivatives(symbol: string): Promise<Derivatives | null> {
  try {
    const res = await fetch(`/api/derivatives?${new URLSearchParams({ symbol })}`);
    return res.ok ? ((await res.json()) as Derivatives) : null;
  } catch {
    return null;
  }
}

/** [time, open, high, low, close, open interest at the bar's start]. */
export type LiqBarRow = [number, number, number, number, number, number];

/** 30 days of 5m bars with open interest, for the liquidation map; null when the server cannot get them. */
export async function fetchLiqBars(symbol: string): Promise<LiqBarRow[] | null> {
  try {
    const res = await fetch(`/api/liqmap?${new URLSearchParams({ symbol })}`);
    return res.ok ? ((await res.json()) as { bars: LiqBarRow[] }).bars : null;
  } catch {
    return null;
  }
}
