export const TIMEFRAMES = ['1m', '5m', '7m', '15m', '1h', '4h', '1d', '1w'] as const;

export type Timeframe = (typeof TIMEFRAMES)[number];

const MINUTE = 60_000;

const TF_MS: Record<Timeframe, number> = {
  '1m': MINUTE,
  '5m': 5 * MINUTE,
  '7m': 7 * MINUTE,
  '15m': 15 * MINUTE,
  '1h': 60 * MINUTE,
  '4h': 240 * MINUTE,
  '1d': 1440 * MINUTE,
  '1w': 7 * 1440 * MINUTE,
};

export function tfToMs(tf: Timeframe): number {
  return TF_MS[tf];
}

export function isHigherTf(htf: Timeframe, tf: Timeframe): boolean {
  return TF_MS[htf] > TF_MS[tf];
}

export function isTimeframe(x: unknown): x is Timeframe {
  return typeof x === 'string' && (TIMEFRAMES as readonly string[]).includes(x);
}
