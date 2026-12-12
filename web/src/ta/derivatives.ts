import { clamp, silent, type ModuleView, type TaInput } from './types.ts';

/** Positioning: open interest against the move, funding and the crowd's long/short ratio (contrarian). */
export function analyze(input: TaInput): ModuleView {
  const d = input.derivatives;
  const c = input.candles;
  if (!d || (d.oiChange24h === null && d.funding === null && d.lsAccounts === null) || c.length < 21) {
    return silent('derivatives', 'Деривативы', 'нет данных');
  }
  const p = Math.sign(c.at(-1)!.close - c.at(-21)!.close);
  const notes: string[] = [];
  let oiTerm = 0;
  if (d.oiChange24h !== null) {
    const o = Math.tanh(d.oiChange24h * 10);
    // New positions with the move back it; falling open interest means the move is closing positions.
    oiTerm = o > 0 ? p * o : -p * Math.abs(o) * 0.3;
    if (Math.abs(d.oiChange24h) >= 0.02) notes.push(`открытый интерес ${d.oiChange24h > 0 ? '+' : ''}${(d.oiChange24h * 100).toFixed(1)}% за сутки`);
  }
  const f = d.funding === null ? 0 : -Math.tanh(d.funding / 0.0005) * 0.5;
  const l = d.lsAccounts === null ? 0 : -Math.tanh((d.lsAccounts - 1) / 1.5) * 0.5;
  if (d.funding !== null && Math.abs(d.funding) >= 0.0003) notes.push(`фандинг ${(d.funding * 100).toFixed(3)}% — перекос в ${d.funding > 0 ? 'лонги' : 'шорты'}`);
  if (d.lsAccounts !== null && (d.lsAccounts >= 2 || d.lsAccounts <= 0.7)) notes.push(`толпа в ${d.lsAccounts >= 2 ? 'лонгах' : 'шортах'} (${d.lsAccounts.toFixed(2)})`);
  const bias = clamp(0.5 * oiTerm + 0.5 * f + 0.5 * l, -1, 1);
  return { id: 'derivatives', name: 'Деривативы', bias, confidence: Math.abs(bias), zones: [], notes: notes.length ? notes.slice(0, 2) : ['без перекосов'] };
}
