import { EventEmitter } from 'node:events';
import type { Candle, ConnStatus, ServerMsg } from '@sm/shared';
import { buildApi } from '../src/api.ts';
import { ChartFeed } from '../src/chartFeed.ts';
import { CandleStore } from '../src/store/candleStore.ts';
import { BinanceRest } from '../src/binance/rest.ts';
import { StatusTracker } from '../src/status.ts';

const bar = (time: number): Candle => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1, closed: true });

class FakeStream extends EventEmitter {
  subscribe = vi.fn();
  unsubscribe = vi.fn();
}

function setup() {
  const stream = new FakeStream();
  const rest = { fetchKlines: vi.fn(async () => [bar(0), bar(60_000), bar(120_000)]) };
  const feed = new ChartFeed({ rest, stream: stream as never, store: new CandleStore() });
  const status = new StatusTracker(stream as never, { pausedUntil: 0 });
  const app = buildApi({ feed, status, symbols: () => new Set(['BTCUSDT', 'ETHUSDT']) });
  return { app, stream, feed, status };
}

test('returns candles for chart', async () => {
  const { app } = setup();
  const res = await app.inject({ url: '/api/chart?symbol=BTCUSDT&tf=15m' });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body.symbol).toBe('BTCUSDT');
  expect(body.tf).toBe('15m');
  expect(body.candles).toHaveLength(3);
});

test('rejects unknown timeframe', async () => {
  const { app } = setup();
  const res = await app.inject({ url: '/api/chart?symbol=BTCUSDT&tf=2h' });
  expect(res.statusCode).toBe(400);
  expect(res.json().error).toContain('timeframe');
});

test('rejects unknown symbol', async () => {
  const { app } = setup();
  const res = await app.inject({ url: '/api/chart?symbol=NOPEUSDT&tf=1m' });
  expect(res.statusCode).toBe(400);
  expect(res.json().error).toContain('symbol');
});

test('ws streams bars and status for subscribed chart', async () => {
  const { app, stream } = setup();
  await app.ready();
  const msgs: ServerMsg[] = [];
  const ws = await app.injectWS('/ws', {}, {
    onInit: (client) => client.on('message', (d) => msgs.push(JSON.parse(String(d)))),
  });
  ws.send(JSON.stringify({ type: 'subscribeChart', symbol: 'BTCUSDT', tf: '1m' }));
  await vi.waitFor(() => expect(stream.subscribe).toHaveBeenCalled());
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: bar(180_000) });
  stream.emit('kline', { symbol: 'ETHUSDT', tf: '1m', candle: bar(180_000) });
  stream.emit('down');
  await vi.waitFor(() => expect(msgs.filter((m) => m.type === 'status')).toHaveLength(2));
  expect(msgs.filter((m) => m.type === 'bar')).toEqual([
    { type: 'bar', symbol: 'BTCUSDT', tf: '1m', candle: bar(180_000) },
  ]);
  expect(msgs.filter((m) => m.type === 'status').map((m) => (m as { status: ConnStatus }).status))
    .toEqual(['reconnecting', 'binance_down']);
  ws.terminate();
  await app.close();
});

test('status follows stream and rate limit', () => {
  const stream = new FakeStream();
  const rest = { pausedUntil: 0 };
  const status = new StatusTracker(stream as never, rest);
  const changes: ConnStatus[] = [];
  status.on('change', (s) => changes.push(s));
  expect(status.current).toBe('reconnecting');
  stream.emit('open');
  rest.pausedUntil = 123;
  status.refresh();
  rest.pausedUntil = 0;
  status.refresh();
  stream.emit('close');
  stream.emit('down');
  stream.emit('reconnected');
  expect(changes).toEqual(['online', 'rate_limited', 'online', 'reconnecting', 'binance_down', 'online']);
});

test('fetchSymbols filters perpetual USDT trading symbols', async () => {
  const body = {
    symbols: [
      { symbol: 'BTCUSDT', contractType: 'PERPETUAL', quoteAsset: 'USDT', status: 'TRADING' },
      { symbol: 'BTCUSDT_260327', contractType: 'CURRENT_QUARTER', quoteAsset: 'USDT', status: 'TRADING' },
      { symbol: 'ETHUSDC', contractType: 'PERPETUAL', quoteAsset: 'USDC', status: 'TRADING' },
      { symbol: 'OLDUSDT', contractType: 'PERPETUAL', quoteAsset: 'USDT', status: 'SETTLING' },
    ],
  };
  const rest = new BinanceRest({ fetch: (async () => new Response(JSON.stringify(body))) as typeof fetch });
  expect(await rest.fetchSymbols()).toEqual(['BTCUSDT']);
});

