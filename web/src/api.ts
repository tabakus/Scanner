import type { Candle, Timeframe } from '@sm/shared';

export interface ChartResponse {
  symbol: string;
  tf: Timeframe;
  candles: Candle[];
}

export async function fetchChart(symbol: string, tf: Timeframe): Promise<ChartResponse> {
  const res = await fetch(`/api/chart?symbol=${encodeURIComponent(symbol)}&tf=${tf}`);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as ChartResponse;
}
