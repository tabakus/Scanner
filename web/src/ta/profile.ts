import { clamp, silent, type ModuleView, type TaInput, type Zone } from './types.ts';
import { median } from './swings.ts';

const BINS = 60;
/** Candles the profile covers (about the visible chart). */
const SPAN = 300;

/** Volume profile: point of control, value area (70%) edges, low-volume voids near the price. */
export function analyze(input: TaInput): ModuleView {
  const c = input.candles.slice(-SPAN);
  if (c.length < 60) return silent('profile', 'Объёмный профиль', 'мало свечей');
  const lo = Math.min(...c.map((x) => x.low));
  const hi = Math.max(...c.map((x) => x.high));
  if (!(hi > lo)) return silent('profile', 'Объёмный профиль');
  const w = (hi - lo) / BINS;
  const vol = new Array<number>(BINS).fill(0);
  for (const x of c) {
    const a = Math.min(BINS - 1, Math.floor((x.low - lo) / w));
    const b = Math.min(BINS - 1, Math.floor((x.high - lo) / w));
    for (let i = a; i <= b; i++) vol[i]! += x.volume / (b - a + 1);
  }
  const total = vol.reduce((s, v) => s + v, 0);
  if (!(total > 0)) return silent('profile', 'Объёмный профиль', 'нет объёма');
  let poc = 0;
  vol.forEach((v, i) => {
    if (v > vol[poc]!) poc = i;
  });
  let l = poc;
  let r = poc;
  let sum = vol[poc]!;
  while (sum < 0.7 * total && (l > 0 || r < BINS - 1)) {
    const left = l > 0 ? vol[l - 1]! : -1;
    const right = r < BINS - 1 ? vol[r + 1]! : -1;
    if (right >= left) sum += vol[++r]!;
    else sum += vol[--l]!;
  }
  const price = (i: number) => lo + i * w;
  const close = c.at(-1)!.close;
  const val = price(l);
  const vah = price(r + 1);
  const zones: Zone[] = [
    { kind: 'poc', from: price(poc), to: price(poc + 1), weight: 0.9, label: 'POC' },
    { kind: 'value', from: vah - w / 2, to: vah + w / 2, weight: 0.5, label: 'VAH' },
    { kind: 'value', from: val - w / 2, to: val + w / 2, weight: 0.5, label: 'VAL' },
  ];
  // Thin volume next to the price: it tends to be crossed quickly.
  const med = median(vol);
  const ci = Math.min(BINS - 1, Math.floor((close - lo) / w));
  for (const dir of [1, -1]) {
    for (let i = ci + dir; i >= 0 && i < BINS && Math.abs(i - ci) <= 8; i += dir) {
      if (vol[i]! < 0.25 * med) {
        zones.push({ kind: 'void', from: price(i), to: price(i + 1), weight: 0.3, label: 'пустота объёма' });
        break;
      }
    }
  }
  let bias = 0;
  let note = 'цена внутри зоны стоимости';
  if (close > vah) {
    bias = 0.5;
    note = 'цена выше зоны стоимости (VAH)';
  } else if (close < val) {
    bias = -0.5;
    note = 'цена ниже зоны стоимости (VAL)';
  } else {
    bias = clamp(((close - (price(poc) + w / 2)) / (vah - val || 1)) * 0.4, -0.2, 0.2);
  }
  return { id: 'profile', name: 'Объёмный профиль', bias, confidence: Math.abs(bias), zones, notes: [note] };
}
