import { tfToMs, type Candle, type Timeframe } from '@sm/shared';
import type { BinanceRest } from './binance/rest.ts';

/** Timeframes Binance does not serve, built from a finer one. Bars are aligned to multiples of their length since the epoch. */
export const DERIVED_FROM: Partial<Record<Timeframe, Timeframe>> = { '7m': '1m' };

/** Source bars per request: 1000 klines weigh 5, 1500 weigh 10, so smaller pages are cheaper per bar. */
const PAGE = 1000;
/** History of a derived pair: each of its bars costs several source bars. */
export const DERIVED_HISTORY = 1000;

export const bucketOf = (time: number, tf: Timeframe): number => Math.floor(time / tfToMs(tf)) * tfToMs(tf);

/** Folds source bars of one bucket (sorted by time) into one bar of `tf`. */
export function fold(src: readonly Candle[], tf: Timeframe): Candle {
  const first = src[0]!;
  const last = src.at(-1)!;
  const time = bucketOf(first.time, tf);
  const step = tfToMs(DERIVED_FROM[tf]!);
  let high = -Infinity;
  let low = Infinity;
  let volume = 0;
  let takerBuy = 0;
  let hasTaker = true;
  for (const c of src) {
    high = Math.max(high, c.high);
    low = Math.min(low, c.low);
    volume += c.volume;
    if (c.takerBuy === undefined) hasTaker = false;
    else takerBuy += c.takerBuy;
  }
  // Closed once the bucket's last source bar has closed.
  const closed = last.closed && last.time === time + tfToMs(tf) - step;
  return { time, open: first.open, high, low, close: last.close, volume, ...(hasTaker ? { takerBuy } : {}), closed };
}

/** Source bars (sorted by time) folded into bars of `tf`. */
export function aggregate(src: readonly Candle[], tf: Timeframe): Candle[] {
  const out: Candle[] = [];
  let group: Candle[] = [];
  for (const c of src) {
    if (group.length && bucketOf(c.time, tf) !== bucketOf(group[0]!.time, tf)) {
      out.push(fold(group, tf));
      group = [];
    }
    group.push(c);
  }
  if (group.length) out.push(fold(group, tf));
  return out;
}

/**
 * Bars of a derived timeframe from source pages read in parallel: the last `limit` bars, or every bar from `startTime`.
 * `tail` is the source bars of the newest bucket, so live source bars can extend it.
 */
export async function fetchDerived(
  rest: Pick<BinanceRest, 'fetchKlines'>,
  symbol: string,
  tf: Timeframe,
  opts: { limit?: number; startTime?: number },
  now: number,
): Promise<{ candles: Candle[]; tail: Candle[] }> {
  const srcTf = DERIVED_FROM[tf]!;
  const step = tfToMs(srcTf);
  const limit = opts.limit ?? 500;
  const start = opts.startTime !== undefined ? bucketOf(opts.startTime, tf) : bucketOf(now, tf) - (limit - 1) * tfToMs(tf);
  const starts: number[] = [];
  for (let t = start; t <= now && starts.length < Math.ceil((limit * tfToMs(tf)) / (PAGE * step)) + 1; t += PAGE * step) starts.push(t);
  const pages = await Promise.all(starts.map((startTime) => rest.fetchKlines(symbol, srcTf, { startTime, limit: PAGE })));
  const byTime = new Map<number, Candle>();
  for (const page of pages) for (const c of page) byTime.set(c.time, c);
  const src = [...byTime.values()].sort((a, b) => a.time - b.time);
  const candles = aggregate(src, tf).slice(-limit);
  const lastBucket = candles.at(-1)?.time;
  return { candles, tail: lastBucket === undefined ? [] : src.filter((c) => bucketOf(c.time, tf) === lastBucket) };
}
