import { trendLineData } from '../src/chart/trendBadge.ts';
import type { DayChannels } from '../src/ta/dailyTrend.ts';
import type { Candle } from '@sm/shared';

const DAY = 86_400_000;
const bar = (time: number): Candle => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 0, closed: true }) as Candle;
const ch = (time: number, hi20: number): DayChannels => ({ time, hi20, lo20: 1, hi55: null, exit10: null });

describe('trendLineData', () => {
  const candles = [bar(DAY), bar(DAY + 3_600_000), bar(2 * DAY)];
  const channels = new Map([[DAY, ch(DAY, 10)], [2 * DAY, ch(2 * DAY, 12)]]);

  it('one point per chart candle, with the levels of its UTC day', () => {
    expect(trendLineData(candles, channels, 'hi20', true)).toEqual([
      { time: DAY / 1000, value: 10 }, { time: (DAY + 3_600_000) / 1000, value: 10 }, { time: 2 * DAY / 1000, value: 12 },
    ]);
    expect(trendLineData(candles, channels, 'hi55', true)).toEqual(candles.map((c) => ({ time: c.time / 1000 })));
  });

  it('switched off: no points at all, so old times cannot spread the candles of another timeframe', () => {
    expect(trendLineData(candles, channels, 'hi20', false)).toEqual([]);
  });
});
