import type { Candle } from '@sm/shared';

/** A point of a drawing: candle time (ms) and price, so drawings stay in place across timeframes. */
export interface Anchor {
  time: number;
  price: number;
}

export type Drawing =
  | { id: string; kind: 'line'; a: Anchor; b: Anchor }
  | { id: string; kind: 'hray'; a: Anchor }
  | { id: string; kind: 'fib'; a: Anchor; b: Anchor };

export type Tool = 'cursor' | 'line' | 'hray' | 'fib' | 'ruler';

/** Ruler from a to b: price change in percent of a, in price, bars between them and the time span. */
export function measure(a: Anchor, b: Anchor, tfMs: number): { pct: number; diff: number; bars: number; ms: number } {
  const diff = b.price - a.price;
  return {
    pct: a.price ? (diff / a.price) * 100 : 0,
    diff,
    bars: Math.round(Math.abs(b.time - a.time) / tfMs),
    ms: Math.abs(b.time - a.time),
  };
}

/** A time span in Russian short units: "45 мин", "3 ч 15 мин", "2 д 4 ч". */
export function formatSpan(ms: number): string {
  const min = Math.round(ms / 60_000);
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  if (d) return h ? `${d} д ${h} ч` : `${d} д`;
  if (h) return m ? `${h} ч ${m} мин` : `${h} ч`;
  return `${m} мин`;
}

/** Retracement levels, from the second point (0) back to the first (1). */
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

/** Price of a fib level: 0 is at the second point, 1 at the first. */
export function fibPrice(d: { a: Anchor; b: Anchor }, level: number): number {
  return d.b.price + (d.a.price - d.b.price) * level;
}

/**
 * Magnet: the candle at `index` (clamped into the data) and its open/high/low/close nearest to `price`.
 * Returns the candle time and that price; without candles the point is returned as is.
 */
export function snapToCandle(candles: readonly Candle[], index: number, price: number): Anchor | null {
  if (!candles.length) return null;
  const c = candles[Math.min(candles.length - 1, Math.max(0, Math.round(index)))]!;
  let best = c.open;
  for (const p of [c.high, c.low, c.close]) if (Math.abs(p - price) < Math.abs(best - price)) best = p;
  return { time: c.time, price: best };
}

/**
 * Bar position (fractional) of a time: inside the data by interpolating between candle times,
 * outside it by whole bars of `tfMs` from the first or last candle.
 */
export function timeToIndex(candles: readonly Candle[], time: number, tfMs: number): number | null {
  const n = candles.length;
  if (!n) return null;
  const first = candles[0]!.time;
  const last = candles[n - 1]!.time;
  if (time <= first) return (time - first) / tfMs;
  if (time >= last) return n - 1 + (time - last) / tfMs;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (candles[mid]!.time <= time) lo = mid;
    else hi = mid;
  }
  const t0 = candles[lo]!.time;
  const t1 = candles[hi]!.time;
  return lo + (t1 > t0 ? (time - t0) / (t1 - t0) : 0);
}

/** Time of a bar position: candle time inside the data, whole bars of `tfMs` past either end. */
export function indexToTime(candles: readonly Candle[], index: number, tfMs: number): number | null {
  const n = candles.length;
  if (!n) return null;
  const i = Math.round(index);
  if (i < 0) return candles[0]!.time + i * tfMs;
  if (i > n - 1) return candles[n - 1]!.time + (i - n + 1) * tfMs;
  return candles[i]!.time;
}

/** Distance from point p to segment a–b, in pixels. */
export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

let seq = 0;
export function newId(): string {
  return `${Date.now().toString(36)}-${(seq++).toString(36)}`;
}

const KEY = (symbol: string) => `sm.drawings.${symbol}`;

function isAnchor(a: unknown): a is Anchor {
  return !!a && typeof (a as Anchor).time === 'number' && typeof (a as Anchor).price === 'number';
}

/** Drawings saved for a pair; anything malformed is dropped. */
export function loadDrawings(symbol: string): Drawing[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY(symbol)) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (d): d is Drawing =>
        !!d && typeof d.id === 'string' && isAnchor(d.a) &&
        (d.kind === 'hray' || ((d.kind === 'line' || d.kind === 'fib') && isAnchor(d.b))),
    );
  } catch {
    return [];
  }
}

const listeners = new Set<(symbol: string) => void>();

/** Calls back with the symbol whenever its drawings are saved (the grid's mini charts redraw). Returns the unsubscribe. */
export function onDrawingsChange(cb: (symbol: string) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function saveDrawings(symbol: string, drawings: readonly Drawing[]): void {
  try {
    if (drawings.length) localStorage.setItem(KEY(symbol), JSON.stringify(drawings));
    else localStorage.removeItem(KEY(symbol));
  } catch {
    /* storage unavailable */
  }
  for (const cb of listeners) cb(symbol);
}

/** The symbol whose drawings a storage key holds (another browser tab saved them), or null. */
export function symbolOfKey(key: string | null): string | null {
  return key?.startsWith('sm.drawings.') ? key.slice('sm.drawings.'.length) : null;
}
