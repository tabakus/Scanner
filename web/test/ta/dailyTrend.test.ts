import type { Candle } from '@sm/shared';
import { dailyTrend, trendChannels } from '../../src/ta/dailyTrend.ts';

const DAY = 86_400_000;
/** Closed daily candles from a list of closes; high/low = close ± 1. */
const days = (closes: number[]): Candle[] =>
  closes.map((c, i) => ({ time: i * DAY, open: c, high: c + 1, low: c - 1, close: c, volume: 1 }) as Candle);

test('flat history: no trend in either system', () => {
  const t = dailyTrend(days(Array(60).fill(100)));
  expect(t.d20.pos).toBe(0);
  expect(t.d55.pos).toBe(0);
  expect(t.label).toBe('нет тренда');
});

test('a close above the 20- and 55-day highs starts both longs; the break levels are the 10- and 20-day lows', () => {
  const closes = [...Array(60).fill(100), 110];
  const t = dailyTrend(days(closes));
  expect(t.d20).toMatchObject({ pos: 1, since: 60 * DAY, exit: 99 }); // lowest low of the last 10 days
  expect(t.d55).toMatchObject({ pos: 1, since: 60 * DAY, exit: 99 });
  expect(t.label).toBe('вверх, сильный');
});

test('a close below the 20-day low turns D20 short and ends the D55 long; exit of the short is the 10-day high', () => {
  const closes = [...Array(60).fill(100), 110, 90];
  const t = dailyTrend(days(closes));
  expect(t.d20).toMatchObject({ pos: -1, since: 61 * DAY, exit: 111 });
  expect(t.d55.pos).toBe(0);
  expect(t.label).toBe('вниз');
});

test('D55 holds the long after D20 has left it: a weak uptrend', () => {
  // Breakout, then a dip below the 10-day low (D20 exits) but not below the 20-day low (D55 stays).
  const closes = [...Array(60).fill(100), ...Array(15).fill(120), 125, ...Array(10).fill(126), 119.5];
  const t = dailyTrend(days(closes));
  expect(t.d20.pos).toBe(0);
  expect(t.d55.pos).toBe(1);
  expect(t.label).toBe('вверх, слабый');
});

test('the candle of the day still forming is not used', () => {
  const c = days([...Array(60).fill(100), 110]);
  const t = dailyTrend(c, 60 * DAY + 1000);
  expect(t.d20.pos).toBe(0);
});

describe('channels per day', () => {
  test('levels of a day come from the days before it; the 10-day exit shows only while D20 holds a position', () => {
    const c = days([...Array(60).fill(100), 110, 112]);
    const ch = trendChannels(c);
    const at = (t: number) => ch.find((x) => x.time === t * DAY)!;
    // Day 60 (the breakout day): channels of days 40–59 / 5–59, no position yet while the day runs.
    expect(at(60)).toEqual({ time: 60 * DAY, hi20: 101, lo20: 99, hi55: 101, exit10: null });
    // Day 61: long since the close of day 60; exit = lowest low of days 51–60.
    expect(at(61)).toMatchObject({ hi20: 111, lo20: 99, exit10: 99 });
    expect(ch[0].time).toBe(20 * DAY);
  });
});
