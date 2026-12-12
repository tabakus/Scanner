import { silent, type ModuleView, type TaInput } from './types.ts';
import { zigzag } from './swings.ts';

/**
 * A simplified wave read from the last two legs: a short counter-leg is a correction inside the impulse,
 * a longer one is a new impulse. Weak on purpose: wave counts did not hold up on history.
 */
export function analyze(input: TaInput): ModuleView {
  if (input.candles.length < 60) return silent('waves', 'Волны', 'мало свечей');
  const s = zigzag(input.candles);
  if (s.length < 3) return silent('waves', 'Волны', 'мало свингов');
  const l1 = s.at(-2)!.price - s.at(-3)!.price;
  const l2 = s.at(-1)!.price - s.at(-2)!.price;
  const r = Math.abs(l2) / (Math.abs(l1) || 1);
  if (r < 0.618) {
    const bias = Math.sign(l1) * 0.4;
    return { id: 'waves', name: 'Волны', bias, confidence: 0.4, zones: [], notes: [`коррекция ${Math.round(r * 100)}% к импульсу ${l1 > 0 ? 'вверх' : 'вниз'}`] };
  }
  if (r > 1) {
    const bias = Math.sign(l2) * 0.4;
    return { id: 'waves', name: 'Волны', bias, confidence: 0.3, zones: [], notes: [`новый импульс ${l2 > 0 ? 'вверх' : 'вниз'} длиннее прошлого хода`] };
  }
  return { id: 'waves', name: 'Волны', bias: 0, confidence: 0, zones: [], notes: ['глубокая коррекция, фаза неясна'] };
}
