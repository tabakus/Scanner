import type { Candle } from '@sm/shared';

/** EMA over the whole series, seeded with the first value. */
export function ema(values: number[], n: number): number[] {
  const k = 2 / (n + 1);
  const out: number[] = [];
  let e = values[0] ?? 0;
  for (const v of values) {
    e = v * k + e * (1 - k);
    out.push(e);
  }
  return out;
}

/** Wilder's moving average; the first n-1 values are a running mean. */
function rma(values: number[], n: number): number[] {
  const out: number[] = [];
  let r = 0;
  values.forEach((v, i) => {
    r = i < n ? (r * i + v) / (i + 1) : (r * (n - 1) + v) / n;
    out.push(r);
  });
  return out;
}

export function rsi(closes: number[], n = 14): number[] {
  const up: number[] = [];
  const dn: number[] = [];
  closes.forEach((c, i) => {
    const d = i ? c - closes[i - 1]! : 0;
    up.push(Math.max(d, 0));
    dn.push(Math.max(-d, 0));
  });
  const g = rma(up, n);
  const l = rma(dn, n);
  return g.map((gi, i) => {
    const li = l[i]!;
    if (li === 0) return gi > 0 ? 100 : 50;
    return 100 - 100 / (1 + gi / li);
  });
}

export function atr(candles: Candle[], n = 14): number[] {
  const tr = candles.map((c, i) => {
    const pc = i ? candles[i - 1]!.close : c.close;
    return Math.max(c.high, pc) - Math.min(c.low, pc);
  });
  return rma(tr, n);
}

/** MACD(12, 26) minus its 9-period signal. */
export function macdHist(closes: number[]): number[] {
  const a = ema(closes, 12);
  const b = ema(closes, 26);
  const macd = a.map((x, i) => x - b[i]!);
  const sig = ema(macd, 9);
  return macd.map((m, i) => m - sig[i]!);
}

export function obv(candles: Candle[]): number[] {
  let v = 0;
  return candles.map((c, i) => {
    if (i) v += c.close > candles[i - 1]!.close ? c.volume : c.close < candles[i - 1]!.close ? -c.volume : 0;
    return v;
  });
}

export interface Swing {
  index: number;
  price: number;
  type: 'high' | 'low';
  /** False for the last extreme, which a reversal has not confirmed yet. */
  confirmed: boolean;
}

/**
 * Highs and lows that the price left by at least atrMult × ATR(14); they alternate.
 * The last one is the running extreme and may still move.
 */
export function zigzag(candles: Candle[], atrMult = 2): Swing[] {
  const a = atr(candles);
  const out: Swing[] = [];
  let dir = 0;
  let cand: Swing | null = null;
  let hiI = 0;
  let loI = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const th = atrMult * a[i]!;
    if (th <= 0) continue;
    if (dir === 0) {
      if (c.high > candles[hiI]!.high) hiI = i;
      if (c.low < candles[loI]!.low) loI = i;
      if (c.high - candles[loI]!.low >= th && loI < i) {
        out.push({ index: loI, price: candles[loI]!.low, type: 'low', confirmed: true });
        dir = 1;
        cand = { index: i, price: c.high, type: 'high', confirmed: false };
      } else if (candles[hiI]!.high - c.low >= th && hiI < i) {
        out.push({ index: hiI, price: candles[hiI]!.high, type: 'high', confirmed: true });
        dir = -1;
        cand = { index: i, price: c.low, type: 'low', confirmed: false };
      }
      continue;
    }
    if (dir === 1) {
      if (c.high >= cand!.price) cand = { index: i, price: c.high, type: 'high', confirmed: false };
      else if (cand!.price - c.low >= th) {
        out.push({ ...cand!, confirmed: true });
        dir = -1;
        cand = { index: i, price: c.low, type: 'low', confirmed: false };
      }
    } else {
      if (c.low <= cand!.price) cand = { index: i, price: c.low, type: 'low', confirmed: false };
      else if (c.high - cand!.price >= th) {
        out.push({ ...cand!, confirmed: true });
        dir = 1;
        cand = { index: i, price: c.high, type: 'high', confirmed: false };
      }
    }
  }
  if (cand) out.push(cand);
  return out;
}

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
