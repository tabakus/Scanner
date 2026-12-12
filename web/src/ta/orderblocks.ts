import type { Candle } from '@sm/shared';
import { clamp, silent, type ModuleView, type TaInput, type Zone } from './types.ts';
import { atr, zigzag } from './swings.ts';

const KEEP = 2;

const body = (x: Candle): [number, number] => [Math.min(x.open, x.close), Math.max(x.open, x.close)];

/** Order blocks (last opposite candle before a structure-breaking move) and fair value gaps, still untouched. */
export function analyze(input: TaInput): ModuleView {
  const c = input.candles;
  if (c.length < 60) return silent('orderblocks', 'Ордер-блоки и FVG', 'мало свечей');
  const a = atr(c).at(-1)!;
  if (!(a > 0)) return silent('orderblocks', 'Ордер-блоки и FVG');
  const close = c.at(-1)!.close;
  const swings = zigzag(c).filter((s) => s.confirmed);
  const bull: Zone[] = [];
  const bear: Zone[] = [];

  for (const s of swings) {
    const j = c.findIndex((x, i) => i > s.index && (s.type === 'high' ? x.close > s.price : x.close < s.price));
    if (j < 0) continue;
    let k = j - 1;
    while (k > 0 && (s.type === 'high' ? !(c[k]!.close < c[k]!.open) : !(c[k]!.close > c[k]!.open))) k--;
    if (k <= 0) continue;
    const [from, to] = body(c[k]!);
    // Dropped once a later close goes through it.
    const broken = c.slice(j + 1).some((x) => (s.type === 'high' ? x.close < from : x.close > to));
    if (broken) continue;
    const z: Zone = { kind: 'ob', from, to, weight: 0.7, label: s.type === 'high' ? 'бычий ордер-блок' : 'медвежий ордер-блок' };
    (s.type === 'high' ? bull : bear).push(z);
  }

  const gapsUp: Zone[] = [];
  const gapsDn: Zone[] = [];
  for (let i = 1; i < c.length - 1; i++) {
    const p = c[i - 1]!;
    const n = c[i + 1]!;
    if (n.low > p.high) {
      let top = n.low;
      const bottom = p.high;
      let filled = false;
      for (const x of c.slice(i + 2)) {
        if (x.low <= bottom) filled = true;
        else top = Math.min(top, x.low);
      }
      if (!filled && top > bottom) gapsUp.push({ kind: 'fvg', from: bottom, to: top, weight: 0.5, label: 'FVG (имбаланс) снизу' });
    } else if (n.high < p.low) {
      let bottom = n.high;
      const top = p.low;
      let filled = false;
      for (const x of c.slice(i + 2)) {
        if (x.high >= top) filled = true;
        else bottom = Math.max(bottom, x.high);
      }
      if (!filled && top > bottom) gapsDn.push({ kind: 'fvg', from: bottom, to: top, weight: 0.5, label: 'FVG (имбаланс) сверху' });
    }
  }
  /** Touching gaps of a straight run are one imbalance. */
  const merge = (zs: Zone[]) =>
    [...zs].sort((x, y) => x.from - y.from).reduce<Zone[]>((out, z) => {
      const last = out.at(-1);
      if (last && z.from <= last.to + 1e-12) last.to = Math.max(last.to, z.to);
      else out.push({ ...z });
      return out;
    }, []);
  const nearest = (zs: Zone[]) =>
    [...zs].sort((x, y) => Math.abs((x.from + x.to) / 2 - close) - Math.abs((y.from + y.to) / 2 - close)).slice(0, KEEP);

  const zones = [...nearest(bull), ...nearest(bear), ...nearest(merge(gapsUp)), ...nearest(merge(gapsDn))];
  const dist = (z: Zone) => Math.min(Math.abs(z.from - close), Math.abs(z.to - close)) / a;
  const supportNear = zones.some((z) => (z.label.startsWith('бычий') || z.label.includes('снизу')) && z.to <= close + 1e-12 && dist(z) <= 3);
  const resistNear = zones.some((z) => (z.label.startsWith('медвежий') || z.label.includes('сверху')) && z.from >= close - 1e-12 && dist(z) <= 3);
  const bias = clamp((supportNear ? 0.3 : 0) - (resistNear ? 0.3 : 0), -1, 1);
  const notes = [
    zones.length
      ? `${bull.length + gapsUp.length ? 'есть опора снизу' : 'опоры снизу нет'}, ${bear.length + gapsDn.length ? 'есть давление сверху' : 'давления сверху нет'}`
      : 'непротестированных блоков и имбалансов нет',
  ];
  return { id: 'orderblocks', name: 'Ордер-блоки и FVG', bias, confidence: Math.abs(bias), zones, notes };
}
