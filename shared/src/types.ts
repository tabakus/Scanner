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
  | { type: 'markup'; symbol: string; tf: Timeframe; markup: Markup }
  /** Server repaired the chart's history (backfill); the client should refetch it. */
  | { type: 'reset'; symbol: string; tf: Timeframe }
  /** The coin list, sent on connect and at most every 2 s after. */
  | { type: 'screener'; rows: ScreenerRow[] }
  /** Breakout setups of the listed coins on the grid timeframe, sent on connect and when they change. */
  | { type: 'setups'; tf: Timeframe; items: SetupItem[] };

/** A coin with a breakout setup on the scanned timeframe. */
export interface SetupItem {
  symbol: string;
  dir: 'up' | 'down';
  status: 'waiting' | 'triggered';
}

/** A mini chart of the grid: one symbol on one timeframe. */
export interface MiniPair {
  symbol: string;
  tf: Timeframe;
}

/** Browser → server. */
export type ClientMsg =
  /** `tol`: level touch tolerance, percent of the price (default 0.05). */
  | { type: 'subscribeChart'; symbol: string; tf: Timeframe; tol?: number; stop?: number }
  | { type: 'unsubscribeChart' }
  /** The full set of grid cards on screen (replaces the previous set). */
  | { type: 'subscribeMinis'; pairs: MiniPair[] }
  /** The grid's common timeframe and settings: the server scans every listed coin for setups on it. */
  | { type: 'gridScan'; tf: Timeframe; tol?: number; stop?: number };
