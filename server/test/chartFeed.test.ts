import { EventEmitter } from 'node:events';
import type { Candle } from '@sm/shared';
import { ChartFeed } from '../src/chartFeed.ts';
import { CandleStore } from '../src/store/candleStore.ts';
import type { KlineEvent } from '../src/binance/stream.ts';

const bar = (time: number, closed = true): Candle => ({
  time, open: 1, high: 1, low: 1, close: 1, volume: 1, closed,
});

class FakeStream extends EventEmitter {
  subscribe = vi.fn();
  unsubscribe = vi.fn();
}

function setup(history: Candle[] = [bar(0), bar(60_000)]) {
  const stream = new FakeStream();
  const rest = { fetchKlines: vi.fn(async () => history) };
  const feed = new ChartFeed({ rest, stream: stream as never, store: new CandleStore() });
  const bars: KlineEvent[] = [];
  feed.on('bar', (e) => bars.push(e));
  return { stream, rest, feed, bars };
}

test('load fetches 1500 candles and subscribes', async () => {
  const { stream, rest, feed } = setup();
  const candles = await feed.load('BTCUSDT', '1m');
  expect(candles.map((c) => c.time)).toEqual([0, 60_000]);
  expect(rest.fetchKlines).toHaveBeenCalledWith('BTCUSDT', '1m', { limit: 1500 });
  expect(stream.subscribe).toHaveBeenCalledWith(['btcusdt@kline_1m']);
});

test('second load reuses loaded data', async () => {
  const { rest, feed } = setup();
  await feed.load('BTCUSDT', '1m');
  await feed.load('BTCUSDT', '1m');
  expect(rest.fetchKlines).toHaveBeenCalledTimes(1);
});

test('ChartFeed emits bars for loaded pair only', async () => {
  const { stream, feed, bars } = setup();
  await feed.load('BTCUSDT', '1m');
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: bar(120_000) });
  stream.emit('kline', { symbol: 'ETHUSDT', tf: '1m', candle: bar(120_000) });
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '5m', candle: bar(120_000) });
  expect(bars).toEqual([{ symbol: 'BTCUSDT', tf: '1m', candle: bar(120_000) }]);
});

test('release unsubscribes at zero refs', async () => {
  const { stream, feed } = setup();
  await feed.load('BTCUSDT', '1m');
  await feed.load('BTCUSDT', '1m');
  feed.release('BTCUSDT', '1m');
  expect(stream.unsubscribe).not.toHaveBeenCalled();
  feed.release('BTCUSDT', '1m');
  expect(stream.unsubscribe).toHaveBeenCalledWith(['btcusdt@kline_1m']);
});

test('backfills gap after reconnect', async () => {
  const { stream, rest, feed, bars } = setup();
  await feed.load('BTCUSDT', '1m');
  rest.fetchKlines.mockResolvedValueOnce([bar(60_000), bar(120_000), bar(180_000, false)]);
  stream.emit('reconnected');
  await vi.waitFor(() => expect(bars).toHaveLength(3));
  expect(rest.fetchKlines).toHaveBeenLastCalledWith('BTCUSDT', '1m', { startTime: 60_000, limit: 1500 });
  expect(bars.map((b) => b.candle.time)).toEqual([60_000, 120_000, 180_000]);
});

test('backfills gap detected in stream', async () => {
  const { stream, rest, feed, bars } = setup();
  await feed.load('BTCUSDT', '1m');
  rest.fetchKlines.mockResolvedValueOnce([bar(60_000), bar(120_000), bar(180_000)]);
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: bar(240_000, false) });
  await vi.waitFor(() => expect(bars).toHaveLength(3));
  expect(bars.map((b) => b.candle.time)).toEqual([120_000, 180_000, 240_000]);
  const loaded = await feed.load('BTCUSDT', '1m');
  expect(loaded.map((c) => c.time)).toEqual([0, 60_000, 120_000, 180_000, 240_000]);
});
