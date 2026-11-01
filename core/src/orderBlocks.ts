import type { Candle, Zone } from '@sm/shared';
import { impulseOrigin } from './impulse.ts';
import type { IndexedBreak } from './structure.ts';

/**
 * One order block per structure break: the last opposite candle between the impulse origin and the
 * break (or the origin candle itself). Broken blocks are dropped; at most `maxPerSide` latest per side.
 */
export function findOrderBlocks(
  candles: readonly Candle[],
  breaks: readonly IndexedBreak[],
  opts: { zone: 'wick' | 'body'; maxPerSide: number },
): Zone[] {
  const zones: Zone[] = [];
  for (const b of breaks) {
    const bull = b.dir === 'bull';
    const origin = impulseOrigin(candles, b);
    let pick = origin;
    for (let i = b.breakIndex; i >= origin; i--) {
      const c = candles[i];
      if (bull ? c.close < c.open : c.close > c.open) {
        pick = i;
        break;
      }
    }
    const c = candles[pick];
    const zone: Zone = {
      kind: 'OB',
      dir: b.dir,
      top: opts.zone === 'wick' ? c.high : Math.max(c.open, c.close),
      bottom: opts.zone === 'wick' ? c.low : Math.min(c.open, c.close),
      startTime: c.time,
      status: 'active',
    };
    for (let j = b.breakIndex + 1; j < candles.length; j++) {
      const k = candles[j];
      if (bull ? k.close < zone.bottom : k.close > zone.top) {
        zone.status = 'broken';
        zone.endTime = k.time;
        break;
      }
      if (bull ? k.low <= zone.top : k.high >= zone.bottom) zone.status = 'tested';
    }
    if (zone.status !== 'broken') zones.push(zone);
  }
  return [...latest(zones, 'bull', opts.maxPerSide), ...latest(zones, 'bear', opts.maxPerSide)]
    .sort((a, b) => a.startTime - b.startTime);
}

function latest(zones: Zone[], dir: Zone['dir'], max: number): Zone[] {
  const seen = new Set<number>();
  const unique = zones.filter((z) => z.dir === dir && !seen.has(z.startTime) && seen.add(z.startTime));
  return unique.sort((a, b) => a.startTime - b.startTime).slice(-max);
}
