import type { Candle, Markup, ScreenerRow, Timeframe } from '@sm/shared';

export interface ChartResponse {
  symbol: string;
  tf: Timeframe;
  candles: Candle[];
  markup: Markup;
  htf?: Timeframe;
}

export async function fetchChart(symbol: string, tf: Timeframe, htf?: Timeframe): Promise<ChartResponse> {
  const q = new URLSearchParams({ symbol, tf });
  if (htf) q.set('htf', htf);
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
