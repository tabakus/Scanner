import { EventEmitter } from 'node:events';
import { BinanceStream, klineStream, type KlineEvent } from '../../src/binance/stream.ts';

class FakeSocket extends EventEmitter {
  sent: unknown[] = [];
  closed = false;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
    this.emit('close');
  }
}

function setup() {
  const sockets: FakeSocket[] = [];
  const stream = new BinanceStream({
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
  });
  return { stream, sockets };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('connects to the market streams endpoint by default', () => {
  const urls: string[] = [];
  const stream = new BinanceStream({ createSocket: (url) => (urls.push(url), new FakeSocket()) });
  stream.start();
  expect(urls).toEqual(['wss://fstream.binance.com/market/stream']);
});

test('klineStream builds stream name', () => {
  expect(klineStream('BTCUSDT', '15m')).toBe('btcusdt@kline_15m');
});

test('parses kline message', () => {
  const { stream, sockets } = setup();
  const events: KlineEvent[] = [];
  stream.on('kline', (e) => events.push(e));
  stream.start();
  sockets[0].emit('open');
  sockets[0].emit('message', Buffer.from(JSON.stringify({
    stream: 'btcusdt@kline_1m',
    data: { e: 'kline', s: 'BTCUSDT', k: { t: 60000, o: '1', h: '2', l: '0.5', c: '1.5', v: '10', V: '4', x: true, i: '1m' } },
  })));
  expect(events).toEqual([{
    symbol: 'BTCUSDT',
    tf: '1m',
    candle: { time: 60000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10, takerBuy: 4, closed: true },
  }]);
});

test('batches subscribe messages', async () => {
  const { stream, sockets } = setup();
  stream.start();
  sockets[0].emit('open');
  stream.subscribe(['a@kline_1m']);
  stream.subscribe(['b@kline_1m']);
  stream.subscribe(['c@kline_1m']);
  expect(sockets[0].sent).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(200);
  expect(sockets[0].sent).toEqual([
    { method: 'SUBSCRIBE', params: ['a@kline_1m', 'b@kline_1m', 'c@kline_1m'], id: expect.any(Number) },
  ]);
});

test('splits large subscriptions into batches of 200 spaced 200 ms', async () => {
  const { stream, sockets } = setup();
  stream.start();
  sockets[0].emit('open');
  stream.subscribe(Array.from({ length: 450 }, (_, i) => `s${i}@kline_1m`));
  await vi.advanceTimersByTimeAsync(200);
  expect(sockets[0].sent).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(400);
  expect(sockets[0].sent.map((m) => (m as { params: string[] }).params.length)).toEqual([200, 200, 50]);
});

test('unsubscribe sends UNSUBSCRIBE', async () => {
  const { stream, sockets } = setup();
  stream.start();
  sockets[0].emit('open');
  stream.subscribe(['a@kline_1m']);
  await vi.advanceTimersByTimeAsync(200);
  stream.unsubscribe(['a@kline_1m', 'never@kline_1m']);
  await vi.advanceTimersByTimeAsync(200);
  expect(sockets[0].sent[1]).toEqual({ method: 'UNSUBSCRIBE', params: ['a@kline_1m'], id: expect.any(Number) });
});

test('shared stream stays subscribed until last unsubscribe', async () => {
  const { stream, sockets } = setup();
  stream.start();
  sockets[0].emit('open');
  stream.subscribe(['a@kline_1m']);
  stream.subscribe(['a@kline_1m']);
  await vi.advanceTimersByTimeAsync(400);
  expect(sockets[0].sent).toEqual([{ method: 'SUBSCRIBE', params: ['a@kline_1m'], id: expect.any(Number) }]);
  stream.unsubscribe(['a@kline_1m']);
  await vi.advanceTimersByTimeAsync(400);
  expect(sockets[0].sent).toHaveLength(1);
  stream.unsubscribe(['a@kline_1m']);
  await vi.advanceTimersByTimeAsync(400);
  expect(sockets[0].sent[1]).toEqual({ method: 'UNSUBSCRIBE', params: ['a@kline_1m'], id: expect.any(Number) });
});

test('reconnects with backoff', async () => {
  const { stream, sockets } = setup();
  stream.start();
  sockets[0].emit('open');
  sockets[0].emit('close');
  await vi.advanceTimersByTimeAsync(999);
  expect(sockets).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(sockets).toHaveLength(2);
  sockets[1].emit('close');
  await vi.advanceTimersByTimeAsync(2000);
  expect(sockets).toHaveLength(3);
  sockets[2].emit('close');
  await vi.advanceTimersByTimeAsync(3999);
  expect(sockets).toHaveLength(3);
  await vi.advanceTimersByTimeAsync(1);
  expect(sockets).toHaveLength(4);
});

test('resubscribes after reconnect', async () => {
  const { stream, sockets } = setup();
  const reconnected = vi.fn();
  stream.on('reconnected', reconnected);
  stream.start();
  sockets[0].emit('open');
  stream.subscribe(['a@kline_1m', 'b@kline_5m']);
  await vi.advanceTimersByTimeAsync(200);
  sockets[0].emit('close');
  await vi.advanceTimersByTimeAsync(1000);
  sockets[1].emit('open');
  expect(reconnected).toHaveBeenCalledTimes(1);
  expect(sockets[1].sent).toEqual([
    { method: 'SUBSCRIBE', params: ['a@kline_1m', 'b@kline_5m'], id: expect.any(Number) },
  ]);
});

test('planned reconnect after 23h', async () => {
  const { stream, sockets } = setup();
  stream.start();
  sockets[0].emit('open');
  await vi.advanceTimersByTimeAsync(23 * 3600_000 - 1);
  expect(sockets[0].closed).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(sockets[0].closed).toBe(true);
  expect(sockets).toHaveLength(2);
});

test('emits down after 3 failures', async () => {
  const { stream, sockets } = setup();
  const down = vi.fn();
  stream.on('down', down);
  stream.start();
  sockets[0].emit('close');
  await vi.advanceTimersByTimeAsync(1000);
  sockets[1].emit('close');
  expect(down).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2000);
  sockets[2].emit('close');
  expect(down).toHaveBeenCalledTimes(1);
});

test('stays down on 4th and 5th failures', async () => {
  const { stream, sockets } = setup();
  const events: string[] = [];
  stream.on('down', () => events.push('down'));
  stream.on('close', () => events.push('close'));
  stream.start();
  for (let i = 0; i < 5; i++) {
    sockets[i].emit('close');
    await vi.advanceTimersByTimeAsync(30_000);
  }
  expect(events).toEqual(['close', 'close', 'down', 'down', 'down']);
});

test('stop prevents reconnect', async () => {
  const { stream, sockets } = setup();
  stream.start();
  sockets[0].emit('open');
  stream.stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sockets).toHaveLength(1);
});
