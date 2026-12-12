import type { Candle } from '@sm/shared';

/** How far the price is likely to go: a volatility cone, not a direction. */
export interface RangeBand {
  /** Bars ahead. */
  h: number;
  /** Standard deviation of the log move over h bars. */
  sd: number;
  lo68: number;
  hi68: number;
  lo95: number;
  hi95: number;
}

export interface RangeOptions {
  /** Bars of history for the volatility. */
  n?: number;
  /** Scale volatility by the hours the band covers (intraday charts only). */
  seasonal?: boolean;
  /** Multipliers of sd for the inner and outer band. */
  k68?: number;
  k95?: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/**
 * Crypto moves have fat tails, so the normal 1 and 1.96 sigma miss: on 30 coins over 1–2 years (1h, 4h)
 * the bands below held 68% and 95% of closes 4–24 bars later, the same in both halves of the period.
 */
export const RANGE_DEFAULTS = { n: 200, k68: 0.82, k95: 2.1 };

function logReturns(c: readonly Candle[], n: number): { r: number; time: number }[] {
  const out: { r: number; time: number }[] = [];
  for (let i = Math.max(1, c.length - n); i < c.length; i++) out.push({ r: Math.log(c[i]!.close / c[i - 1]!.close), time: c[i]!.time });
  return out;
}

const rms = (xs: number[]) => Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / (xs.length || 1));
/** Mean absolute value: less swayed by one wild candle than rms. */
const mabs = (xs: number[]) => xs.reduce((s, x) => s + Math.abs(x), 0) / (xs.length || 1);

/**
 * How busy each hour of the day is relative to the average: 24 ratios of the mean absolute return in that UTC hour.
 * Null on daily and longer charts, or when some hour has fewer than three bars.
 */
export function hourProfile(c: readonly Candle[], tfMs: number, n = 24 * 30): number[] | null {
  if (tfMs >= DAY) return null;
  const rs = logReturns(c, Math.min(n, Math.round((30 * DAY) / tfMs)));
  const base = mabs(rs.map((x) => x.r));
  if (!(base > 0)) return null;
  const by: number[][] = Array.from({ length: 24 }, () => []);
  for (const x of rs) by[new Date(x.time).getUTCHours()]!.push(x.r);
  const step = Math.max(1, Math.round(tfMs / HOUR));
  const prof: number[] = [];
  for (let h = 0; h < 24; h++) {
    if (h % step !== 0 && tfMs >= HOUR) {
      prof.push(1);
      continue;
    }
    if (by[h]!.length < 3) return null;
    prof.push(mabs(by[h]!) / base);
  }
  return prof;
}

/** Bands for each horizon around the last close. */
export function expectedRange(c: readonly Candle[], tfMs: number, horizons: number[], o: RangeOptions = {}): RangeBand[] {
  const last = c.at(-1);
  if (!last || c.length < 30) return [];
  const sigma = rms(logReturns(c, o.n ?? RANGE_DEFAULTS.n).map((x) => x.r));
  const prof = o.seasonal === false ? null : hourProfile(c, tfMs);
  const k68 = o.k68 ?? RANGE_DEFAULTS.k68;
  const k95 = o.k95 ?? RANGE_DEFAULTS.k95;
  return horizons.map((h) => {
    let v = 0;
    for (let j = 1; j <= h; j++) {
      const f = prof ? prof[new Date(last.time + j * tfMs).getUTCHours()]! : 1;
      v += f * f;
    }
    const sd = sigma * Math.sqrt(v);
    const p = last.close;
    return { h, sd, lo68: p * Math.exp(-k68 * sd), hi68: p * Math.exp(k68 * sd), lo95: p * Math.exp(-k95 * sd), hi95: p * Math.exp(k95 * sd) };
  });
}
