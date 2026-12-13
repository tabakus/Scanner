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
  /** Taker buy volume in base asset, when the source provides it. */
  takerBuy?: number;
  closed: boolean;
}

export type ConnStatus = 'online' | 'reconnecting' | 'binance_down' | 'rate_limited';

/** Server → browser. */
export type ServerMsg =
  | { type: 'bar'; symbol: string; tf: Timeframe; candle: Candle }
  | { type: 'status'; status: ConnStatus }
  /** Server repaired the chart's history (backfill); the client should refetch it. */
  | { type: 'reset'; symbol: string; tf: Timeframe }
  /** The coin list, sent on connect and at most every 2 s after. */
  | { type: 'screener'; rows: ScreenerRow[] }
  /** Order book of the subscribed coin, at most every 100 ms: bids from the best down, asks from the best up. */
  | { type: 'book'; symbol: string; tick: number; bids: [number, number][]; asks: [number, number][] }
  /** Trades of the subscribed coin since the last message; `buy` = the aggressor bought. */
  | { type: 'trades'; symbol: string; trades: BookTrade[] };

export interface BookTrade {
  p: number;
  q: number;
  buy: boolean;
  t: number;
}

/** A mini chart of the grid: one symbol on one timeframe. */
export interface MiniPair {
  symbol: string;
  tf: Timeframe;
}

/** Browser → server. */
export type ClientMsg =
  | { type: 'subscribeChart'; symbol: string; tf: Timeframe }
  | { type: 'unsubscribeChart' }
  /** The full set of grid cards on screen (replaces the previous set). */
  | { type: 'subscribeMinis'; pairs: MiniPair[] }
  /** The order book panel shows this coin (replaces the previous one). */
  | { type: 'subscribeBook'; symbol: string }
  | { type: 'unsubscribeBook' };


/** Futures positioning of a symbol from Binance; a field is null when its source failed. */
export interface Derivatives {
  /** Open interest in USDT. */
  oi: number | null;
  /** 0.05 = +5% over 24 h. */
  oiChange24h: number | null;
  funding: number | null;
  /** Unix ms of the next funding payment. */
  nextFunding: number | null;
  /** Long/short ratio of all accounts. */
  lsAccounts: number | null;
}
