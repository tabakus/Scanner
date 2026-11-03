import type { Dir } from './markup.ts';
import type { Timeframe } from './timeframe.ts';

/** The breakout level nearest to the price on the screener timeframe (15m). */
export interface ScreenerLevel {
  price: number;
  side: 'resistance' | 'support';
  /** Distance from the last close, in ATR of 15m. */
  distAtr: number;
  squeeze: boolean;
  tags: string[];
}

/** A potential trade situation that lights up in the coin list. */
export interface Setup {
  /** squeeze: a triangle into a level (breakout pending); breakout: a level just broken with volume; break: a structure-break signal. */
  kind: 'squeeze' | 'breakout' | 'break';
  tf: Timeframe;
  /** Expected direction of the move. */
  dir: Dir;
  grade?: 'A' | 'B';
  /** The level (squeeze, breakout) or the broken swing (break). */
  price: number;
  /** When it happened: last touch (squeeze), breakout candle, break candle. */
  time: number;
}

export interface ScreenerRow {
  symbol: string;
  /** loading: history is still being fetched; no score yet. */
  status: 'loading' | 'ready';
  /** 0–100, null while loading. */
  score: number | null;
  inPlay: boolean;
  price: number;
  /** Volume of the last 15 minutes relative to the average 15 minutes of the last 24 h. */
  rvol15: number | null;
  /** Price change over the last hour, as a fraction (0.01 = +1%). */
  chg1h: number | null;
  /** ATR(14) of 5m candles as a percent of the price. */
  atrPct5m: number | null;
  /** Open interest change over 15 minutes / 1 hour, as a fraction. */
  oiChg15: number | null;
  oiChg1h: number | null;
  funding: number | null;
  level: ScreenerLevel | null;
  setups: Setup[];
}
