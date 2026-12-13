/** Pure helpers of the «Стакан» panel: price rows, grouping by step, densities and short numbers. */

export type Level = [price: number, qty: number];

export interface BookSides {
  /** From the best (highest) bid down. */
  bids: Level[];
  /** From the best (lowest) ask up. */
  asks: Level[];
}

export interface LadderRow {
  price: number;
  /** Dollars resting on the ask / bid side at this row (price × quantity, summed over the step). */
  ask: number;
  bid: number;
}

const EPS = 1e-9;

/** Tick × multiplier, rid of float noise (0.1 × 3 = 0.3, not 0.30000000000000004). */
export function stepOf(tick: number, mult: number): number {
  return Number((tick * mult).toPrecision(12));
}

/** Decimals needed to print prices on this step. */
export function decimalsOf(step: number): number {
  const s = String(step);
  const exp = /e-(\d+)$/.exec(s);
  if (exp) return Number(exp[1]) + ((s.split('e')[0]!.split('.')[1] ?? '').length);
  return (s.split('.')[1] ?? '').length;
}

/** The row at or below the best bid: where the ladder sits when it follows the price. */
export function centerPrice(book: BookSides, step: number): number | null {
  const best = book.bids[0]?.[0] ?? book.asks[0]?.[0];
  if (best === undefined) return null;
  return round(Math.floor(best / step + EPS) * step, step);
}

/**
 * `rows` price rows from the top down, `center` at index floor(rows / 2). On a coarse step a bid joins the
 * row at or below its price and an ask the row at or above, so neither side spills over the spread.
 */
export function buildLadder(book: BookSides, step: number, center: number, rows: number): LadderRow[] {
  const bids = new Map<number, number>();
  const asks = new Map<number, number>();
  for (const [p, q] of book.bids) add(bids, Math.floor(p / step + EPS), p * q);
  for (const [p, q] of book.asks) add(asks, Math.ceil(p / step - EPS), p * q);
  const top = Math.round(center / step) + Math.floor(rows / 2);
  const out: LadderRow[] = [];
  for (let i = 0; i < rows; i++) {
    const k = top - i;
    out.push({ price: round(k * step, step), ask: asks.get(k) ?? 0, bid: bids.get(k) ?? 0 });
  }
  return out;
}

/** Levels at least this big stand out: 5 medians of the non-empty ones; Infinity when all are empty. */
export function bigThreshold(values: number[]): number {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return Infinity;
  const mid = v.length >> 1;
  const median = v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
  return median * 5;
}

/** 512 · 12.3K · 123K · 1.23M; empty for zero. */
export function formatUsd(v: number): string {
  if (v <= 0) return '';
  if (v < 1_000) return String(Math.round(v));
  if (v < 100_000) return `${(v / 1_000).toFixed(1)}K`;
  if (v < 1_000_000) return `${Math.round(v / 1_000)}K`;
  if (v < 100_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  return `${Math.round(v / 1_000_000)}M`;
}

function add(m: Map<number, number>, k: number, usd: number): void {
  m.set(k, (m.get(k) ?? 0) + usd);
}

function round(price: number, step: number): number {
  return Number(price.toFixed(decimalsOf(step)));
}

export interface Density {
  side: 'bid' | 'ask';
  /** The bucket's price: bids round down to it, asks up. */
  price: number;
  usd: number;
}

/**
 * Densities to mark on the chart: levels of 5 medians and more, summed into `bucket`-wide rows (one row ≈ a few
 * pixels of the chart), the `perSide` biggest rows of each side; asks first, each side biggest first.
 */
export function densities(book: BookSides, bucket: number, perSide: number): Density[] {
  if (!(bucket > 0)) return [];
  // A density is a big order: a level of 5 medians of all levels. Only those add up into the chart rows, so a
  // thick but even book does not turn every row into one.
  const big = bigThreshold([...book.bids, ...book.asks].map(([p, q]) => p * q));
  const bids = new Map<number, number>();
  const asks = new Map<number, number>();
  for (const [p, q] of book.bids) if (p * q >= big) add(bids, Math.floor(p / bucket + EPS), p * q);
  for (const [p, q] of book.asks) if (p * q >= big) add(asks, Math.ceil(p / bucket - EPS), p * q);
  const pick = (m: Map<number, number>, side: Density['side']): Density[] =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, perSide)
      .map(([k, usd]) => ({ side, price: k * bucket, usd }));
  return [...pick(asks, 'ask'), ...pick(bids, 'bid')];
}
