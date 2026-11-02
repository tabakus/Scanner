import { loadManualFib, saveManualFib, snapPrice } from '../src/chart/fibTool.ts';

test('snapPrice sticks to the candle high or low within tolerance', () => {
  const c = { high: 110, low: 100 };
  expect(snapPrice(c, 109.6, 0.5)).toBe(110);
  expect(snapPrice(c, 100.4, 0.5)).toBe(100);
  expect(snapPrice(c, 105, 0.5)).toBe(105);
});

test('snapPrice without a candle keeps the price', () => {
  expect(snapPrice(undefined, 42, 1)).toBe(42);
});

test('manual fib is saved per symbol and timeframe', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  const fib = { a: { time: 1, price: 100 }, b: { time: 2, price: 200 } };
  saveManualFib('BTCUSDT', '15m', fib, storage);
  expect(loadManualFib('BTCUSDT', '15m', storage)).toEqual(fib);
  expect(loadManualFib('BTCUSDT', '1h', storage)).toBeNull();
  saveManualFib('BTCUSDT', '15m', null, storage);
  expect(loadManualFib('BTCUSDT', '15m', storage)).toBeNull();
});

test('broken stored value loads as null', () => {
  const storage = { getItem: () => '{oops', setItem: () => {}, removeItem: () => {} };
  expect(loadManualFib('X', '1m', storage)).toBeNull();
});
