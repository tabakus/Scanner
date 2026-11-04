/** One coin of the list: Binance 24h rolling statistics of a liquid USDT perpetual. */
export interface ScreenerRow {
  symbol: string;
  price: number;
  /** 24h turnover in USDT. */
  quoteVolume: number;
  /** Price change over 24 h, in percent (+2.5 = +2.5%). */
  changePct: number;
  /** 24h range relative to the low, in percent: (high − low) / low × 100. */
  volatilityPct: number;
  /** Number of trades over 24 h. */
  trades: number;
}
