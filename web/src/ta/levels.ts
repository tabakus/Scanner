import type { Candle } from '@sm/shared';
import { clamp, silent, type ModuleView, type TaInput, type Zone } from './types.ts';
import { atr, zigzag } from './swings.ts';

/** Swing prices closer than this many ATR are one level. */
const CLUSTER_ATR = 0.25;
/** Levels farther than this many ATR from the price are left out. */
const RADIUS_ATR = 15;

interface Cluster {
  sum: number;
  n: number;
  lo: number;
  hi: number;
}

function clusters(prices: number[], tol: number): Cluster[] {
  const out: Cluster[] = [];
  for (const p of [...prices].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && p - last.hi <= tol) {
      last.sum += p;
      last.n++;
      last.hi = p;
    } else out.push({ sum: p, n: 1, lo: p, hi: p });
  }
  return out;
}

function swingPrices(candles: Candle[]): number[] {
  return zigzag(candles)
    .filter((s) => s.confirmed)
    .map((s) => s.price);
}

/** Round step for a price: 47 000 → 1 000, 110 → 10, 1.23 → 0.1. */
export function roundStep(price: number): number {
  return 10 ** Math.floor(Math.log10(price)) / 10;
}

/** Support and resistance: swing clusters with touch counts, higher-timeframe swings, round numbers. */
export function analyze(input: TaInput): ModuleView {
  const c = input.candles;
  if (c.length < 60) return silent('levels', 'Уровни', 'мало свечей');
  const a = atr(c).at(-1)!;
  const close = c.at(-1)!.close;
  if (!(a > 0)) return silent('levels', 'Уровни');
  const near = (p: number) => Math.abs(p - close) <= RADIUS_ATR * a;
  const half = CLUSTER_ATR * a;
  const zones: Zone[] = [];

  for (const k of clusters(swingPrices(c), half)) {
    const mid = k.sum / k.n;
    if (!near(mid)) continue;
    zones.push({
      kind: 'level',
      from: Math.min(k.lo, mid - half),
      to: Math.max(k.hi, mid + half),
      weight: Math.min(1, 0.3 + 0.2 * k.n),
      label: k.n > 1 ? `уровень, ${k.n} касания` : 'уровень',
    });
  }
  for (const k of clusters(swingPrices(input.higher), half)) {
    const mid = k.sum / k.n;
    if (!near(mid)) continue;
    zones.push({ kind: 'history', from: mid - half, to: mid + half, weight: Math.min(1, 0.5 + 0.15 * k.n), label: 'уровень старшего ТФ' });
  }
  const step = roundStep(close);
  for (const r of [Math.floor(close / step) * step, Math.ceil(close / step) * step]) {
    if (zones.some((z) => z.kind === 'round' && z.from <= r && z.to >= r)) continue;
    zones.push({ kind: 'round', from: r - half / 2, to: r + half / 2, weight: 0.2, label: `круглое ${r}` });
  }

  // A slight lean towards the side with stronger nearby support than resistance.
  const within = (z: Zone) => Math.abs((z.from + z.to) / 2 - close) <= 2 * a;
  const below = zones.filter((z) => z.to < close && within(z)).reduce((s, z) => s + z.weight, 0);
  const above = zones.filter((z) => z.from > close && within(z)).reduce((s, z) => s + z.weight, 0);
  const bias = clamp((below - above) / 2, -0.5, 0.5);
  const notes: string[] = [];
  if (above > below + 0.3) notes.push('рядом сверху сопротивление сильнее поддержки');
  else if (below > above + 0.3) notes.push('рядом снизу поддержка сильнее сопротивления');
  else notes.push('сильных уровней рядом с ценой нет перевеса');
  return { id: 'levels', name: 'Уровни', bias, confidence: Math.abs(bias), zones, notes };
}
