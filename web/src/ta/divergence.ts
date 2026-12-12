import { silent, type ModuleView, type TaInput } from './types.ts';
import { macdHist, obv, rsi, zigzag, type Swing } from './swings.ts';

/** The later swing of the pair must be this recent to matter. */
const RECENT_BARS = 30;

type Kind = 'медвежья' | 'бычья' | 'скрытая медвежья' | 'скрытая бычья';

function kindOf(a: Swing, b: Swing, osc: number[]): Kind | null {
  const pa = a.price;
  const pb = b.price;
  const oa = osc[a.index]!;
  const ob = osc[b.index]!;
  if (a.type === 'high') {
    if (pb > pa && ob < oa) return 'медвежья';
    if (pb < pa && ob > oa) return 'скрытая медвежья';
  } else {
    if (pb < pa && ob > oa) return 'бычья';
    if (pb > pa && ob < oa) return 'скрытая бычья';
  }
  return null;
}

/** Divergences of RSI, MACD histogram and OBV against price over the last two highs and the last two lows. */
export function analyze(input: TaInput): ModuleView {
  const c = input.candles;
  if (c.length < 60) return silent('divergence', 'Дивергенции', 'мало свечей');
  // Only swings a reversal has confirmed: the running extreme may still move.
  const swings = zigzag(c).filter((x) => x.confirmed);
  const closes = c.map((x) => x.close);
  const oscs: [string, number[]][] = [['RSI', rsi(closes)], ['MACD', macdHist(closes)], ['OBV', obv(c)]];
  let best: { kind: Kind; by: string[]; at: number } | null = null;
  for (const type of ['high', 'low'] as const) {
    const s = swings.filter((x) => x.type === type);
    if (s.length < 2) continue;
    const [a, b] = [s.at(-2)!, s.at(-1)!];
    if (b.index < c.length - RECENT_BARS) continue;
    const found = new Map<Kind, string[]>();
    for (const [name, osc] of oscs) {
      const k = kindOf(a, b, osc);
      if (k) found.set(k, [...(found.get(k) ?? []), name]);
    }
    for (const [kind, by] of found) {
      // RSI is required; MACD and OBV only add confidence.
      if (!by.includes('RSI')) continue;
      if (!best || b.index > best.at || (b.index === best.at && by.length > best.by.length)) best = { kind, by, at: b.index };
    }
  }
  if (!best) return { id: 'divergence', name: 'Дивергенции', bias: 0, confidence: 0, zones: [], notes: ['дивергенций нет'] };
  const sign = best.kind.endsWith('бычья') ? 1 : -1;
  const strength = (best.kind.startsWith('скрытая') ? 0.5 : 0.7) * (0.6 + 0.2 * (best.by.length - 1));
  return {
    id: 'divergence',
    name: 'Дивергенции',
    bias: sign * strength,
    confidence: strength,
    zones: [],
    notes: [`${best.kind} дивергенция (${best.by.join(', ')})`],
  };
}
