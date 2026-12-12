import type { Candle } from '@sm/shared';
import { distToSegment, fibPrice, formatSpan, indexToTime, measure, snapToCandle, timeToIndex } from '../src/chart/drawings.ts';

const M = 60_000;
const candle = (time: number, open: number, high: number, low: number, close: number): Candle =>
  ({ time, open, high, low, close, volume: 1 }) as Candle;
const candles = [candle(0, 10, 12, 9, 11), candle(M, 11, 15, 10, 14), candle(2 * M, 14, 14.5, 13, 13.5)];

test('magnet snaps to the nearest open/high/low/close of the candle under the cursor', () => {
  expect(snapToCandle(candles, 1, 14.8)).toEqual({ time: M, price: 15 });
  expect(snapToCandle(candles, 1.4, 10.2)).toEqual({ time: M, price: 10 });
  expect(snapToCandle(candles, 7, 1)).toEqual({ time: 2 * M, price: 13 }); // past the last bar: the last candle
  expect(snapToCandle([], 0, 5)).toBeNull();
});

test('time and bar position convert both ways, also past the data', () => {
  expect(timeToIndex(candles, M, M)).toBe(1);
  expect(timeToIndex(candles, M / 2, M)).toBe(0.5);
  expect(timeToIndex(candles, 5 * M, M)).toBe(5);
  expect(timeToIndex(candles, -2 * M, M)).toBe(-2);
  expect(indexToTime(candles, 1.2, M)).toBe(M);
  expect(indexToTime(candles, 4, M)).toBe(4 * M);
  expect(indexToTime(candles, -1, M)).toBe(-M);
});

test('fib levels: 0 at the second point, 1 at the first', () => {
  const d = { a: { time: 0, price: 100 }, b: { time: M, price: 200 } };
  expect(fibPrice(d, 0)).toBe(200);
  expect(fibPrice(d, 1)).toBe(100);
  expect(fibPrice(d, 0.5)).toBe(150);
  expect(fibPrice(d, 0.618)).toBeCloseTo(138.2);
});

test('distance to a segment', () => {
  expect(distToSegment(5, 3, 0, 0, 10, 0)).toBe(3);
  expect(distToSegment(13, 4, 0, 0, 10, 0)).toBe(5); // beyond the end: distance to the end point
});

test('ruler: percent of the first point, price change, bars and time span', () => {
  const r = measure({ time: 0, price: 200 }, { time: 12 * M, price: 210 }, M);
  expect(r.pct).toBeCloseTo(5);
  expect(r.diff).toBe(10);
  expect(r.bars).toBe(12);
  const down = measure({ time: 5 * M, price: 200 }, { time: 0, price: 150 }, M);
  expect(down.pct).toBeCloseTo(-25);
  expect(down.bars).toBe(5); // backwards in time still counts bars
});

test('time span in short Russian units', () => {
  expect(formatSpan(45 * M)).toBe('45 мин');
  expect(formatSpan(195 * M)).toBe('3 ч 15 мин');
  expect(formatSpan(120 * M)).toBe('2 ч');
  expect(formatSpan((2 * 1440 + 4 * 60) * M)).toBe('2 д 4 ч');
  expect(formatSpan(1440 * M)).toBe('1 д');
});

test('saving drawings notifies listeners with the symbol, and a removed listener hears nothing', async () => {
  const { saveDrawings, onDrawingsChange, loadDrawings } = await import('../src/chart/drawings.ts');
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  const heard: string[] = [];
  const off = onDrawingsChange((s) => heard.push(s));
  saveDrawings('BTCUSDT', [{ id: '1', kind: 'hray', a: { time: 0, price: 5 } }]);
  expect(heard).toEqual(['BTCUSDT']);
  expect(loadDrawings('BTCUSDT')).toHaveLength(1);
  off();
  saveDrawings('BTCUSDT', []);
  expect(heard).toEqual(['BTCUSDT']);
  vi.unstubAllGlobals();
});
