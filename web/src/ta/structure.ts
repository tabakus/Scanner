import { silent, type ModuleView, type TaInput } from './types.ts';
import { atr, zigzag, type Swing } from './swings.ts';

/** -1, 0, 1: lower highs and lows / mixed / higher highs and lows, from the last two confirmed of each. */
function swingTrend(highs: Swing[], lows: Swing[]): number {
  if (highs.length < 2 || lows.length < 2) return 0;
  const hh = highs.at(-1)!.price > highs.at(-2)!.price;
  const hl = lows.at(-1)!.price > lows.at(-2)!.price;
  if (hh && hl) return 1;
  if (!hh && !hl) return -1;
  return 0;
}

/** Market structure: swings, break of structure (BOS) and change of character (CHoCH). */
export function analyze(input: TaInput): ModuleView {
  const c = input.candles;
  if (c.length < 60) return silent('structure', 'Структура', 'мало свечей');
  const confirmed = zigzag(c).filter((s) => s.confirmed);
  const highs = confirmed.filter((s) => s.type === 'high');
  const lows = confirmed.filter((s) => s.type === 'low');
  if (!highs.length || !lows.length) return silent('structure', 'Структура', 'свингов пока нет');
  const close = c.at(-1)!.close;
  const a = atr(c).at(-1)!;
  const lastHigh = highs.at(-1)!;
  const lastLow = lows.at(-1)!;
  const prior = swingTrend(highs, lows);

  let bias = prior * 0.4;
  let note = prior > 0 ? 'повышающиеся максимумы и минимумы' : prior < 0 ? 'понижающиеся максимумы и минимумы' : 'структура смешанная';
  let protectedSwing: Swing | null = prior > 0 ? lastLow : prior < 0 ? lastHigh : null;
  if (close > lastHigh.price) {
    const bos = prior >= 0;
    bias = bos ? 0.8 : 0.6;
    note = `${bos ? 'BOS' : 'CHoCH'} вверх: закрытие выше максимума ${lastHigh.price}`;
    protectedSwing = lastLow;
  } else if (close < lastLow.price) {
    const bos = prior <= 0;
    bias = bos ? -0.8 : -0.6;
    note = `${bos ? 'BOS' : 'CHoCH'} вниз: закрытие ниже минимума ${lastLow.price}`;
    protectedSwing = lastHigh;
  }

  const half = 0.25 * a;
  const zones = protectedSwing
    ? [{
        kind: 'level' as const,
        from: protectedSwing.price - half,
        to: protectedSwing.price + half,
        weight: 0.8,
        label: protectedSwing.type === 'low' ? 'защищённый минимум' : 'защищённый максимум',
      }]
    : [];
  return {
    id: 'structure',
    name: 'Структура',
    bias,
    confidence: Math.abs(bias),
    zones,
    invalidation: protectedSwing?.price,
    notes: [note],
  };
}
