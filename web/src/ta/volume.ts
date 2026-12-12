import { clamp, silent, type ModuleView, type TaInput } from './types.ts';
import { median } from './swings.ts';

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);

/** Who is aggressive (taker buy share) and whether volume backs the move. */
export function analyze(input: TaInput): ModuleView {
  const c = input.candles;
  if (c.length < 40) return silent('volume', 'Объём', 'мало свечей');
  const last20 = c.slice(-20);
  const vol = last20.reduce((s, x) => s + x.volume, 0);
  const hasBuy = last20.every((x) => x.takerBuy !== undefined);
  const share = hasBuy && vol > 0 ? last20.reduce((s, x) => s + x.takerBuy!, 0) / vol : 0.5;
  const b = clamp((share - 0.5) * 4, -1, 1);

  const move = c.at(-1)!.close - c.at(-21)!.close;
  const p = Math.sign(move);
  const recent = mean(c.slice(-10).map((x) => x.volume));
  const before = mean(c.slice(-20, -10).map((x) => x.volume));
  const r = before > 0 && recent > 0 ? recent / before : 1;
  // Volume growing with the move confirms it; fading volume argues against it.
  const v = p * Math.tanh(Math.log(r) * 2);

  const bias = clamp(0.5 * b + 0.5 * v, -1, 1);
  const notes: string[] = [];
  if (hasBuy && Math.abs(share - 0.5) > 0.03) notes.push(`покупки по рынку ${Math.round(share * 100)}% за 20 свечей`);
  if (p !== 0) notes.push(r > 1.15 ? 'объём растёт вместе с движением' : r < 0.85 ? 'движение на затухающем объёме' : 'объём ровный');
  const med = median(c.slice(-21, -1).map((x) => x.volume));
  if (med > 0 && c.at(-1)!.volume > 2 * med) notes.push('всплеск объёма на последней свече');
  return { id: 'volume', name: 'Объём', bias, confidence: Math.abs(bias), zones: [], notes: notes.slice(0, 2) };
}
