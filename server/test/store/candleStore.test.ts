import type { Candle } from '@sm/shared';
import { CandleStore } from '../../src/store/candleStore.ts';

const bar = (time: number, close = 1): Candle => ({
  time, open: close, high: close, low: close, close, volume: 1, closed: true,
});

test('upsert replaces bar with same time', () => {
  const s = new CandleStore();
  s.upsert('BTCUSDT', '1m', bar(0, 1));
  s.upsert('BTCUSDT', '1m', bar(0, 2));
  expect(s.get('BTCUSDT', '1m')).toEqual([bar(0, 2)]);
});

test('ignores bar older than last', () => {
  const s = new CandleStore();
  s.upsert('BTCUSDT', '1m', bar(60_000));
  s.upsert('BTCUSDT', '1m', bar(0));
  expect(s.get('BTCUSDT', '1m').map((c) => c.time)).toEqual([60_000]);
});

test('reports gap', () => {
  const s = new CandleStore();
  expect(s.upsert('BTCUSDT', '1m', bar(0))).toEqual({ gap: false });
  expect(s.upsert('BTCUSDT', '1m', bar(60_000))).toEqual({ gap: false });
  expect(s.upsert('BTCUSDT', '1m', bar(240_000))).toEqual({ gap: true });
});

test('trims to capacity', () => {
  const s = new CandleStore({ '1m': 3 });
  for (let i = 0; i < 5; i++) s.upsert('BTCUSDT', '1m', bar(i * 60_000));
  expect(s.get('BTCUSDT', '1m').map((c) => c.time)).toEqual([120_000, 180_000, 240_000]);
});

test('setHistory replaces and trims', () => {
  const s = new CandleStore({ '5m': 2 });
  s.upsert('ETHUSDT', '5m', bar(0));
  s.setHistory('ETHUSDT', '5m', [bar(300_000), bar(600_000), bar(900_000)]);
  expect(s.get('ETHUSDT', '5m').map((c) => c.time)).toEqual([600_000, 900_000]);
  expect(s.last('ETHUSDT', '5m')?.time).toBe(900_000);
});

test('default capacities are 1440 for 1m and 500 otherwise', () => {
  const s = new CandleStore();
  for (let i = 0; i < 1500; i++) {
    s.upsert('X', '1m', bar(i * 60_000));
    s.upsert('X', '1h', bar(i * 3_600_000));
  }
  expect(s.get('X', '1m')).toHaveLength(1440);
  expect(s.get('X', '1h')).toHaveLength(500);
});
