import { silent, type ModuleView, type TaInput, type Zone } from './types.ts';
import { zigzag } from './swings.ts';

const ru = (x: number) => String(x).replace('.', ',');

/** Fibonacci grid of the last impulse: the 0.5–0.618 reversal zone and 1.272 / 1.618 extensions. */
export function analyze(input: TaInput): ModuleView {
  const c = input.candles;
  if (c.length < 60) return silent('fib', 'Фибоначчи', 'мало свечей');
  const s = zigzag(c);
  if (s.length < 2) return silent('fib', 'Фибоначчи', 'импульса нет');
  // The running extreme is the pullback; the impulse is the leg before it.
  const last = s.at(-1)!;
  const [a, b] = last.confirmed || s.length < 3 ? [s.at(-2)!, last] : [s.at(-3)!, s.at(-2)!];
  const span = b.price - a.price;
  if (span === 0) return silent('fib', 'Фибоначчи');
  const up = span > 0;
  const at = (r: number) => b.price - span * r;
  const golden = [at(0.618), at(0.5)].sort((x, y) => x - y) as [number, number];
  const zones: Zone[] = [
    { kind: 'fib', from: golden[0], to: golden[1], weight: 0.7, label: `Фибо 0,5–0,618` },
    ...[1.272, 1.618].map((r): Zone => {
      const p = a.price + span * r;
      const w = Math.abs(span) * 0.01;
      return { kind: 'fib', from: p - w, to: p + w, weight: 0.4, label: `Фибо ${ru(r)}` };
    }),
  ];
  const close = c.at(-1)!.close;
  const inGolden = close >= golden[0] && close <= golden[1];
  const retraced = (b.price - close) / span;
  let bias = 0;
  let note = `импульс ${up ? 'вверх' : 'вниз'}, откат ${Math.round(retraced * 100)}%`;
  if (inGolden) {
    bias = up ? 0.5 : -0.5;
    note = `откат в зону разворота 0,5–0,618 после импульса ${up ? 'вверх' : 'вниз'}`;
  } else if (retraced > 0.786) {
    bias = up ? -0.3 : 0.3;
    note = `откат глубже 0,786 — импульс ${up ? 'вверх' : 'вниз'} под вопросом`;
  }
  return { id: 'fib', name: 'Фибоначчи', bias, confidence: Math.abs(bias), zones, notes: [note] };
}
