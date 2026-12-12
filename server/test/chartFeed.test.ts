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

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

function resets(feed: ChartFeed) {
  const out: string[] = [];
  feed.on('reset', (symbol, tf) => out.push(`${symbol}:${tf}`));
  return out;
}

test('backfills after reconnect and resets clients', async () => {
  const { stream, rest, feed } = setup();
  const reset = resets(feed);
  await feed.load('BTCUSDT', '1m');
  rest.fetchKlines.mockResolvedValueOnce([bar(60_000), bar(120_000), bar(180_000, false)]);
  stream.emit('reconnected');
  await vi.waitFor(() => expect(reset).toEqual(['BTCUSDT:1m']));
  expect(rest.fetchKlines).toHaveBeenLastCalledWith('BTCUSDT', '1m', { startTime: 60_000, limit: 1500 });
  expect(feed.candles('BTCUSDT', '1m').map((c) => c.time)).toEqual([0, 60_000, 120_000, 180_000]);
});

test('reconnect catch-up finalizes stale bar even when a live bar arrived first', async () => {
  const { stream, rest, feed, bars } = setup([bar(0), bar(60_000, false)]);
  const reset = resets(feed);
  await feed.load('BTCUSDT', '1m');
  const d = deferred<Candle[]>();
  rest.fetchKlines.mockReturnValueOnce(d.promise);
  stream.emit('reconnected');
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: bar(120_000, false) });
  expect(bars).toEqual([]);
  d.resolve([{ ...bar(60_000), close: 7 }, bar(120_000, false)]);
  await vi.waitFor(() => expect(reset).toHaveLength(1));
  const stored = feed.candles('BTCUSDT', '1m');
  expect(stored.map((c) => [c.time, c.closed])).toEqual([[0, true], [60_000, true], [120_000, false]]);
  expect(stored[1].close).toBe(7);
});

test('gap backfill suppresses live bars, keeps the newest live bar and resets', async () => {
  const { stream, rest, feed, bars } = setup();
  const reset = resets(feed);
  await feed.load('BTCUSDT', '1m');
  const d = deferred<Candle[]>();
  rest.fetchKlines.mockReturnValueOnce(d.promise);
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: bar(240_000, false) });
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: { ...bar(240_000, false), close: 9 } });
  expect(bars).toEqual([]);
  d.resolve([bar(60_000), bar(120_000), bar(180_000), bar(240_000, false)]);
  await vi.waitFor(() => expect(reset).toHaveLength(1));
  const stored = feed.candles('BTCUSDT', '1m');
  expect(stored.map((c) => c.time)).toEqual([0, 60_000, 120_000, 180_000, 240_000]);
  expect(stored[4].close).toBe(9);
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: bar(240_000) });
  expect(bars).toHaveLength(1);
});

test('failed backfill is retried on a later kline', async () => {
  const stream = new FakeStream();
  const rest = { fetchKlines: vi.fn(async () => [bar(0), bar(60_000)]) };
  const feed = new ChartFeed({ rest, stream: stream as never, store: new CandleStore(), retryMs: 0 });
  feed.on('error', () => {});
  const reset = resets(feed);
  await feed.load('BTCUSDT', '1m');
  rest.fetchKlines.mockRejectedValueOnce(new Error('429'));
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: bar(240_000, false) });
  await vi.waitFor(() => expect(rest.fetchKlines).toHaveBeenCalledTimes(2));
  rest.fetchKlines.mockResolvedValueOnce([bar(60_000), bar(120_000), bar(180_000)]);
  await new Promise((r) => setTimeout(r, 0));
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: bar(240_000) });
  await vi.waitFor(() => expect(reset).toHaveLength(1));
  expect(rest.fetchKlines).toHaveBeenLastCalledWith('BTCUSDT', '1m', { startTime: 60_000, limit: 1500 });
  expect(feed.candles('BTCUSDT', '1m').map((c) => c.time)).toEqual([0, 60_000, 120_000, 180_000, 240_000]);
});

test('concurrent failed loads release every ref', async () => {
  const { stream, rest, feed } = setup();
  rest.fetchKlines.mockRejectedValueOnce(new Error('boom'));
  const results = await Promise.allSettled([feed.load('BTCUSDT', '1m'), feed.load('BTCUSDT', '1m')]);
  expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  await feed.load('BTCUSDT', '1m');
  feed.release('BTCUSDT', '1m');
  expect(stream.unsubscribe).toHaveBeenCalledWith(['btcusdt@kline_1m']);
});

test('a failed chart load does not unsubscribe a stream it never subscribed', async () => {
  const { stream, rest, feed } = setup();
  rest.fetchKlines.mockRejectedValueOnce(new Error('429'));
  await expect(feed.load('BTCUSDT', '1m')).rejects.toThrow('429');
  expect(stream.unsubscribe).not.toHaveBeenCalled();
  await feed.load('BTCUSDT', '1m');
  feed.release('BTCUSDT', '1m');
  expect(stream.unsubscribe).toHaveBeenCalledTimes(1);
});

describe('7m charts are built from the 1m stream', () => {
  const M = 60_000;
  const min = (i: number, o: Partial<Candle> = {}): Candle => ({
    time: i * M, open: i, high: i, low: i, close: i, volume: 1, closed: true, ...o,
  });

  function setup7(minutes: Candle[]) {
    const stream = new FakeStream();
    const rest = { fetchKlines: vi.fn(async (_s: string, _tf: string, o: { startTime?: number; limit?: number }) => minutes.filter((c) => c.time >= (o.startTime ?? 0))) };
    const feed = new ChartFeed({ rest, stream: stream as never, store: new CandleStore(), now: () => minutes.at(-1)!.time + 1 });
    const bars: KlineEvent[] = [];
    feed.on('bar', (e) => bars.push(e));
    return { stream, rest, feed, bars };
  }

  test('load folds 1m history and subscribes the 1m stream', async () => {
    const { stream, feed, rest } = setup7([min(7), min(8), min(9, { closed: false })]);
    const candles = await feed.load('BTCUSDT', '7m');
    expect(rest.fetchKlines.mock.calls.every((c) => c[1] === '1m')).toBe(true);
    expect(candles.map((c) => [c.time, c.open, c.close, c.volume, c.closed])).toEqual([[7 * M, 7, 9, 3, false]]);
    expect(stream.subscribe).toHaveBeenCalledWith(['btcusdt@kline_1m']);
    feed.release('BTCUSDT', '7m');
    expect(stream.unsubscribe).toHaveBeenCalledWith(['btcusdt@kline_1m']);
  });

  test('live minutes update the forming 7m bar without losing the earlier minutes', async () => {
    const { stream, feed, bars } = setup7([min(7), min(8), min(9, { closed: false })]);
    await feed.load('BTCUSDT', '7m');
    stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: min(9, { close: 9.5, high: 10, volume: 2 }) });
    stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: min(10, { closed: false, low: 2 }) });
    const last = bars.at(-1)!;
    expect(last.tf).toBe('7m');
    expect(last.candle).toMatchObject({ time: 7 * M, open: 7, high: 10, low: 2, close: 10, volume: 5, closed: false });
  });

  test('the last minute of the bucket closes the 7m bar and the next minute opens a new one', async () => {
    const { stream, feed, bars } = setup7([min(7), min(8), min(9), min(10), min(11), min(12), min(13, { closed: false })]);
    await feed.load('BTCUSDT', '7m');
    stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: min(13) });
    expect(bars.at(-1)!.candle).toMatchObject({ time: 7 * M, close: 13, volume: 7, closed: true });
    stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: min(14, { closed: false }) });
    expect(bars.at(-1)!.candle).toMatchObject({ time: 14 * M, open: 14, volume: 1, closed: false });
    expect(feed.candles('BTCUSDT', '7m').map((c) => c.time)).toEqual([7 * M, 14 * M]);
  });
});
