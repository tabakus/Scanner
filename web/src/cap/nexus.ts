import type { Candle } from '@sm/shared';

/**
 * NEXUS "Капитуляция" (port of the user's TradingView indicator, v2).
 * 1) Coin capitulation: a dump of 19.2%+ in 24h while 30%+ of large alts are 10%+ below their 24h high →
 *    a limit 25% under the signal close for 24h → long, target +20%, stop −25%, out within 48h.
 * 2) Market capitulation: 30%+ of large alts 20%+ down → a long on a coin 30%+ below its 24h high, held 24h.
 */

/** The 34 large alts whose drawdowns make the market background. */
export const BASKET = [
  'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'DOT', 'LTC',
  'BCH', 'TRX', 'NEAR', 'ATOM', 'UNI', 'FIL', 'ETC', 'XLM', 'AAVE', 'ALGO',
  'SAND', 'MANA', 'AXS', 'CRV', 'XTZ', 'THETA', 'CHZ', 'GALA', 'INJ', 'OP',
  'ARB', 'SUI', 'APT', 'LDO',
].map((s) => `${s}USDT`);

export interface NexusParams {
  dumpPct: number;
  capPct: number;
  tpPct: number;
  slPct: number;
  holdH: number;
  mkt1: number;
  showRaw: boolean;
  mkt2: number;
  coinDD: number;
  hold2: number;
}

export const DEFAULTS: NexusParams = {
  dumpPct: 19.23, capPct: 25, tpPct: 20, slPct: 25, holdH: 48, mkt1: 30, showRaw: false, mkt2: 30, coinDD: 30, hold2: 24,
};

/** Share (percent) of the basket 10%+ and 20%+ below the 24h high; null with fewer than 12 alts. */
export interface Breadth {
  b10: number | null;
  b20: number | null;
  n: number;
}

const H = 3_600_000;
const MIN_ALTS = 12;

/** Bars of the chart timeframe in `h` hours (1–5000). */
export function hours(h: number, tfMs: number): number {
  return Math.max(1, Math.min(5000, Math.round((h * H) / tfMs)));
}

/** Close against the highest high of the last 24 one-hour bars, percent, by bar time. */
export function drawdowns(hourly: readonly Candle[]): Map<number, number> {
  const out = new Map<number, number>();
  for (let i = 0; i < hourly.length; i++) {
    let hi = -Infinity;
    for (let k = Math.max(0, i - 23); k <= i; k++) hi = Math.max(hi, hourly[k]!.high);
    out.set(hourly[i]!.time, (hourly[i]!.close / hi - 1) * 100);
  }
  return out;
}

/** Market breadth by hour from each alt's drawdowns. */
export function breadth(alts: readonly Map<number, number>[]): Map<number, Breadth> {
  const times = new Set<number>();
  for (const a of alts) for (const t of a.keys()) times.add(t);
  const out = new Map<number, Breadth>();
  for (const t of times) {
    let n = 0;
    let n10 = 0;
    let n20 = 0;
    for (const a of alts) {
      const x = a.get(t);
      if (x === undefined || !Number.isFinite(x)) continue;
      n++;
      if (x <= -10) n10++;
      if (x <= -20) n20++;
    }
    out.set(t, n >= MIN_ALTS ? { b10: (n10 * 100) / n, b20: (n20 * 100) / n, n } : { b10: null, b20: null, n });
  }
  return out;
}

const NONE: Breadth = { b10: null, b20: null, n: 0 };

/** Breadth for a chart bar: the last hour that has ended inside the bar (no look into its future), else the latest one before. */
export function breadthAt(byHour: ReadonlyMap<number, Breadth>, time: number, tfMs: number): Breadth {
  const last = Math.floor((time + tfMs) / H) * H - H;
  for (let t = last, k = 0; k <= Math.max(2, tfMs / H); t -= H, k++) {
    const b = byHour.get(t);
    if (b) return b;
  }
  return NONE;
}

export interface NexusResult {
  /** Limit lines after a dump: from the signal bar for a day. */
  limits: { from: number; to: number; price: number; panic: boolean; b10: number | null }[];
  /** Filled limits: entry with target and stop lines until the hold ends. */
  entries: { index: number; price: number; tp: number; sl: number; to: number; panic: boolean }[];
  /** Market capitulation starts (a label when no coin long came on that bar). */
  marketEvents: { index: number; b20: number }[];
  /** Longs on this coin during a market capitulation. */
  marketLongs: { index: number; price: number; to: number; dd: number }[];
  /** Bar ranges (inclusive) while 30%+ of alts are 20%+ down. */
  panicBars: [number, number][];
  /** State at the last bar, for the panel. */
  last: Breadth & { coinDD: number | null };
}

const ge = (x: number | null, min: number) => x !== null && x >= min;

/** Runs the indicator over closed candles of the chart timeframe. */
export function computeNexus(
  c: readonly Candle[],
  tfMs: number,
  marketAt: (time: number) => Breadth,
  p: NexusParams = DEFAULTS,
): NexusResult {
  const W = hours(24, tfMs);
  const res: NexusResult = { limits: [], entries: [], marketEvents: [], marketLongs: [], panicBars: [], last: { ...NONE, coinDD: null } };
  let lvl: number | null = null;
  let lvlEnd = 0;
  let lvlPanic = false;
  let lastEv = -1e9;
  let lastCoin = -1e9;
  const hiOf = (end: number) => {
    let hi = -Infinity;
    for (let k = Math.max(0, end - W + 1); k <= end; k++) hi = Math.max(hi, c[k]!.high);
    return hi;
  };
  const loOf = (end: number) => {
    let lo = Infinity;
    for (let k = Math.max(0, end - W + 1); k <= end; k++) lo = Math.min(lo, c[k]!.low);
    return lo;
  };
  for (let i = 0; i < c.length; i++) {
    const b = c[i]!;
    const m = marketAt(b.time);
    const hiW = hiOf(i);
    const coinDD24 = (b.close / hiW - 1) * 100;
    if (i > 0) {
      const loW = loOf(i - 1);
      const hiW1 = hiOf(i - 1);
      const fall = (1 - Math.min(loW, b.low) / hiW1) * 100;
      const sigL = b.low <= loW && b.close > b.open && fall >= p.dumpPct;
      // 1) Coin capitulation.
      if (sigL) {
        lvl = b.close * (1 - p.capPct / 100);
        lvlEnd = i + W;
        lvlPanic = ge(m.b10, p.mkt1);
        if (lvlPanic || p.showRaw) res.limits.push({ from: i, to: lvlEnd, price: lvl, panic: lvlPanic, b10: m.b10 });
      }
    }
    if (lvl !== null && i > lvlEnd - W && i <= lvlEnd && b.low <= lvl && (lvlPanic || p.showRaw)) {
      const e = Math.min(b.open, lvl);
      res.entries.push({ index: i, price: e, tp: e * (1 + p.tpPct / 100), sl: e * (1 - p.slPct / 100), to: i + hours(p.holdH, tfMs), panic: lvlPanic });
      lvl = null;
    }
    if (i > lvlEnd) lvl = null;
    // 2) Market capitulation.
    const crash = ge(m.b20, p.mkt2);
    const mktEv = crash && i - lastEv > hours(72, tfMs);
    if (mktEv) lastEv = i;
    if (crash) {
      const r = res.panicBars.at(-1);
      if (r && r[1] === i - 1) r[1] = i;
      else res.panicBars.push([i, i]);
    }
    const mktCoin = crash && coinDD24 <= -p.coinDD && i - lastEv <= hours(3, tfMs);
    if (mktCoin && i - lastCoin > hours(72, tfMs)) {
      lastCoin = i;
      res.marketLongs.push({ index: i, price: b.close, to: i + hours(p.hold2, tfMs), dd: coinDD24 });
    } else if (mktEv) {
      res.marketEvents.push({ index: i, b20: m.b20! });
    }
    if (i === c.length - 1) res.last = { ...m, coinDD: coinDD24 };
  }
  return res;
}
