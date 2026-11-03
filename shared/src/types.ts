import type { Markup } from './markup.ts';
import type { ScreenerRow } from './screener.ts';
import type { Timeframe } from './timeframe.ts';

/** One candle. `time` is the open time in ms (UTC). */
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closed: boolean;
}

export type ConnStatus = 'online' | 'reconnecting' | 'binance_down' | 'rate_limited';

/** Server → browser. */
export type ServerMsg =
  | { type: 'bar'; symbol: string; tf: Timeframe; candle: Candle }
  | { type: 'status'; status: ConnStatus }
  | { type: 'markup'; symbol: string; tf: Timeframe; markup: Markup; htfMarkup?: Markup }
  /** Server repaired the chart's history (backfill); the client should refetch it. */
  | { type: 'reset'; symbol: string; tf: Timeframe }
  /** The coin list, sent on connect and at most every 2 s after. */
  | { type: 'screener'; rows: ScreenerRow[] };

/** Browser → server. */
export type ClientMsg =
  | { type: 'subscribeChart'; symbol: string; tf: Timeframe; htf?: Timeframe }
  | { type: 'unsubscribeChart' };
