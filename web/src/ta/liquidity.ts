import { clamp, silent, type ModuleView, type TaInput, type Zone } from './types.ts';
import { atr, zigzag, type Swing } from './swings.ts';

/** Swing extremes closer than this many ATR count as equal (stops pile up behind them). */
const EQUAL_ATR = 0.1;
/** A sweep counts within this many last candles. */
const SWEEP_BARS = 5;

function equalGroups(swings: Swing[], tol: number): Swing[][] {
  const sorted = [...swings].sort((a, b) => a.price - b.price);
  const out: Swing[][] = [];
  for (const s of sorted) {
    const g = out.at(-1);
    if (g && s.price - g.at(-1)!.price <= tol) g.push(s);
    else out.push([s]);
  }
  return out.filter((g) => g.length >= 2);
}

/** Liquidity: equal highs and lows (stop pools) and recent sweeps that closed back. */
export function analyze(input: TaInput): ModuleView {
  const c = input.candles;
  if (c.length < 60) return silent('liquidity', 'Ликвидность', 'мало свечей');
  const a = atr(c).at(-1)!;
  if (!(a > 0)) return silent('liquidity', 'Ликвидность');
  const close = c.at(-1)!.close;
  const swings = zigzag(c).filter((s) => s.confirmed);
  const zones: Zone[] = [];
  const pad = 0.3 * a;
  for (const g of equalGroups(swings.filter((s) => s.type === 'high'), EQUAL_ATR * a)) {
    const top = Math.max(...g.map((s) => s.price));
    if (top > close) zones.push({ kind: 'liquidity', from: top, to: top + pad, weight: Math.min(1, 0.3 + 0.2 * g.length), label: `равные вершины ×${g.length}` });
  }
  for (const g of equalGroups(swings.filter((s) => s.type === 'low'), EQUAL_ATR * a)) {
    const bottom = Math.min(...g.map((s) => s.price));
    if (bottom < close) zones.push({ kind: 'liquidity', from: bottom - pad, to: bottom, weight: Math.min(1, 0.3 + 0.2 * g.length), label: `равные днища ×${g.length}` });
  }

  let bias = 0;
  const notes: string[] = [];
  const start = c.length - SWEEP_BARS;
  const before = swings.filter((s) => s.index < start);
  const lastLow = before.filter((s) => s.type === 'low').at(-1);
  const lastHigh = before.filter((s) => s.type === 'high').at(-1);
  for (let i = start; i < c.length; i++) {
    const x = c[i]!;
    if (lastLow && x.low < lastLow.price && x.close > lastLow.price) {
      bias = 0.6;
      notes[0] = `сбор ликвидности снизу под ${lastLow.price} с возвратом`;
    }
    if (lastHigh && x.high > lastHigh.price && x.close < lastHigh.price) {
      bias = -0.6;
      notes[0] = `сбор ликвидности сверху над ${lastHigh.price} с возвратом`;
    }
  }
  // Untaken pools attract price a little.
  const above = zones.filter((z) => z.from > close).reduce((s, z) => s + z.weight, 0);
  const below = zones.filter((z) => z.to < close).reduce((s, z) => s + z.weight, 0);
  if (!notes.length) {
    bias = clamp((above - below) * 0.15, -0.3, 0.3);
    notes.push(zones.length ? `пулы стопов: сверху ${above ? 'есть' : 'нет'}, снизу ${below ? 'есть' : 'нет'}` : 'явных пулов стопов нет');
  }
  return { id: 'liquidity', name: 'Ликвидность', bias, confidence: Math.abs(bias), zones, notes };
}
