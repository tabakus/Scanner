import type { Candle, Zone } from '@sm/shared';

/**
 * Three-candle fair value gaps of at least `minAtr × ATR`. Later candles shrink the gap as they
 * trade into it; fully filled gaps are dropped.
 */
export function findFvgs(candles: readonly Candle[], atrValues: readonly number[], opts: { minAtr: number }): Zone[] {
  const zones: Zone[] = [];
  for (let i = 2; i < candles.length; i++) {
    const a = candles[i - 2];
    const c = candles[i];
    const min = opts.minAtr * atrValues[i];
    if (Number.isNaN(min)) continue;

    let zone: Zone | null = null;
    if (c.low > a.high && c.low - a.high >= min) {
      zone = { kind: 'FVG', dir: 'bull', top: c.low, bottom: a.high, startTime: candles[i - 1].time, status: 'active' };
    } else if (c.high < a.low && a.low - c.high >= min) {
      zone = { kind: 'FVG', dir: 'bear', top: a.low, bottom: c.high, startTime: candles[i - 1].time, status: 'active' };
    }
    if (!zone) continue;

    for (let j = i + 1; j < candles.length; j++) {
      const k = candles[j];
      if (zone.dir === 'bull') {
        if (k.low <= zone.bottom) {
          zone.status = 'filled';
        } else if (k.low < zone.top) {
          zone.top = k.low;
          zone.status = 'tested';
        }
      } else if (k.high >= zone.top) {
        zone.status = 'filled';
      } else if (k.high > zone.bottom) {
        zone.bottom = k.high;
        zone.status = 'tested';
      }
      if (zone.status === 'filled') {
        zone.endTime = k.time;
        break;
      }
    }
    if (zone.status !== 'filled') zones.push(zone);
  }
  return zones;
}
