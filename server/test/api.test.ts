import { EventEmitter } from 'node:events';
import { isHigherTf, type Candle, type ConnStatus, type ScreenerRow, type ServerMsg } from '@sm/shared';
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

test('rapid chart switch does not leak subscriptions', async () => {
  const stream = new FakeStream();
  const rest = {
    fetchKlines: vi.fn(() => new Promise<Candle[]>((r) => setTimeout(() => r([bar(0)]), 20))),
  };
  const feed = new ChartFeed({ rest, stream: stream as never, store: new CandleStore() });
  const status = new StatusTracker(stream as never, { pausedUntil: 0 });
  const app = buildApi({ feed, status, symbols: () => new Set(['BTCUSDT', 'ETHUSDT']) });
  await app.ready();
  const ws = await app.injectWS('/ws');
  ws.send(JSON.stringify({ type: 'subscribeChart', symbol: 'BTCUSDT', tf: '5m' }));
  await new Promise((r) => setTimeout(r, 5));
  ws.send(JSON.stringify({ type: 'subscribeChart', symbol: 'ETHUSDT', tf: '5m' }));
  await vi.waitFor(() => expect(stream.subscribe).toHaveBeenCalledTimes(2), { timeout: 2000 });
  await vi.waitFor(() => {
    const unsubscribed = stream.unsubscribe.mock.calls.flatMap((c) => c[0]);
    expect(unsubscribed).toEqual(['btcusdt@kline_5m']);
  }, { timeout: 2000 });
  ws.terminate();
  await app.close();
});

test('forwards feed reset of the chart as a reset message', async () => {
  const { app, stream, feed } = setup();
  await app.ready();
  const msgs: ServerMsg[] = [];
  const ws = await app.injectWS('/ws', {}, {
    onInit: (client) => client.on('message', (d) => msgs.push(JSON.parse(String(d)))),
  });
  ws.send(JSON.stringify({ type: 'subscribeChart', symbol: 'BTCUSDT', tf: '5m' }));
  await vi.waitFor(() => expect(stream.subscribe).toHaveBeenCalledTimes(1));
  feed.emit('reset', 'ETHUSDT', '5m');
  feed.emit('reset', 'BTCUSDT', '4h');
  feed.emit('reset', 'BTCUSDT', '5m');
  await vi.waitFor(() => expect(msgs.filter((m) => m.type === 'reset')).toHaveLength(1));
  expect(msgs.filter((m) => m.type === 'reset')).toEqual([
    { type: 'reset', symbol: 'BTCUSDT', tf: '5m' },
  ]);
  ws.terminate();
  await app.close();
});

test('isHigherTf', () => {
  expect(isHigherTf('1h', '15m')).toBe(true);
  expect(isHigherTf('15m', '15m')).toBe(false);
  expect(isHigherTf('5m', '1h')).toBe(false);
});

function setupWithRest() {
  const stream = new FakeStream();
  const rest = { fetchKlines: vi.fn(async (_s: string, _tf: string) => [bar(0), bar(60_000)]) };
  const feed = new ChartFeed({ rest, stream: stream as never, store: new CandleStore() });
  const status = new StatusTracker(stream as never, { pausedUntil: 0 });
  return { app: buildApi({ feed, status, symbols: () => new Set(['BTCUSDT']) }), rest };
}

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



class FakeScreener extends EventEmitter {
  rows: ScreenerRow[] = [screenerRow('BTCUSDT')];
}
function screenerRow(symbol: string): ScreenerRow {
  return {
    symbol, price: 1, quoteVolume: 200e6, changePct: 1.5, volatilityPct: 4, trades: 1000,
  };
}
function setupScreener() {
  const stream = new FakeStream();
  const rest = { fetchKlines: vi.fn(async () => [bar(0)]) };
  const feed = new ChartFeed({ rest, stream: stream as never, store: new CandleStore() });
  const status = new StatusTracker(stream as never, { pausedUntil: 0 });
  const screener = new FakeScreener();
  const app = buildApi({ feed, status, symbols: () => new Set(['BTCUSDT']), screener, screenerThrottleMs: 300 });
  return { app, screener };
}

test('returns screener rows', async () => {
  const { app } = setupScreener();
  const res = await app.inject({ url: '/api/screener' });
  expect(res.json()).toEqual({ rows: [screenerRow('BTCUSDT')] });
});

test('sends screener rows on connect', async () => {
  const { app } = setupScreener();
  await app.ready();
  const msgs: ServerMsg[] = [];
  const ws = await app.injectWS('/ws', {}, { onInit: (c) => c.on('message', (d) => msgs.push(JSON.parse(String(d)))) });
  await vi.waitFor(() => expect(msgs.some((m) => m.type === 'screener')).toBe(true));
  ws.terminate();
  await app.close();
});

test('throttles screener broadcasts to one per 2 s', async () => {
  // Same logic with a 300 ms window: the first update after connect waits for the window, then the latest rows go out.
  const { app, screener } = setupScreener();
  await app.ready();
  const msgs: ServerMsg[] = [];
  const ws = await app.injectWS('/ws', {}, { onInit: (c) => c.on('message', (d) => msgs.push(JSON.parse(String(d)))) });
  await vi.waitFor(() => expect(msgs.filter((m) => m.type === 'screener')).toHaveLength(1));
  for (let i = 0; i < 5; i++) screener.emit('update', [screenerRow('C' + i + 'USDT')]);
  await new Promise((r) => setTimeout(r, 100));
  expect(msgs.filter((m) => m.type === 'screener')).toHaveLength(1);
  await vi.waitFor(() => expect(msgs.filter((m) => m.type === 'screener')).toHaveLength(2), { timeout: 1000 });
  await new Promise((r) => setTimeout(r, 400));
  const screens = msgs.filter((m) => m.type === 'screener') as { rows: ScreenerRow[] }[];
  expect(screens).toHaveLength(2);
  expect(screens[1].rows[0].symbol).toBe('C4USDT');
  ws.terminate();
  await app.close();
});

// ---- mini charts (grid) ----

function setupMinis(symbols: string[] = ['BTCUSDT', 'ETHUSDT']) {
  const stream = new FakeStream();
  const rest = { fetchKlines: vi.fn(async () => [bar(0), bar(60_000), bar(120_000)]) };
  const feed = new ChartFeed({ rest, stream: stream as never, store: new CandleStore() });
  const status = new StatusTracker(stream as never, { pausedUntil: 0 });
  const app = buildApi({ feed, status, symbols: () => new Set(symbols) });
  const connect = async () => {
    await app.ready();
    const msgs: ServerMsg[] = [];
    const ws = await app.injectWS('/ws', {}, { onInit: (c) => c.on('message', (d) => msgs.push(JSON.parse(String(d)))) });
    return { ws, msgs };
  };
  return { app, stream, rest, connect };
}

test('candles endpoint returns the last limit candles', async () => {
  const { app } = setupMinis();
  const res = await app.inject({ url: '/api/candles?symbol=BTCUSDT&tf=5m&limit=2' });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body).toMatchObject({ symbol: 'BTCUSDT', tf: '5m' });
  expect(body.candles.map((c: Candle) => c.time)).toEqual([60_000, 120_000]);
  expect(body.markup).toBeUndefined();
});

test('candles endpoint defaults to 300 and caps at 1500', async () => {
  const { app, rest } = setupMinis();
  rest.fetchKlines.mockImplementation(async () => Array.from({ length: 1600 }, (_, i) => bar(i * 60_000)));
  expect((await app.inject({ url: '/api/candles?symbol=BTCUSDT&tf=1m' })).json().candles).toHaveLength(300);
  const big = await app.inject({ url: '/api/candles?symbol=BTCUSDT&tf=1m&limit=99999' });
  expect(big.statusCode).toBe(200);
  expect(big.json().candles.length).toBeLessThanOrEqual(1500);
});

test('candles endpoint rejects unknown symbol or timeframe', async () => {
  const { app } = setupMinis();
  expect((await app.inject({ url: '/api/candles?symbol=NOPEUSDT&tf=1m' })).statusCode).toBe(400);
  expect((await app.inject({ url: '/api/candles?symbol=BTCUSDT&tf=2h' })).statusCode).toBe(400);
});

test('subscribeMinis subscribes new pairs and streams their bars', async () => {
  const { app, stream, connect } = setupMinis();
  const { ws, msgs } = await connect();
  ws.send(JSON.stringify({ type: 'subscribeMinis', pairs: [{ symbol: 'BTCUSDT', tf: '5m' }, { symbol: 'ETHUSDT', tf: '1m' }] }));
  await vi.waitFor(() => expect(stream.subscribe).toHaveBeenCalledTimes(2));
  stream.emit('kline', { symbol: 'ETHUSDT', tf: '1m', candle: bar(180_000) });
  await vi.waitFor(() => expect(msgs).toContainEqual({ type: 'bar', symbol: 'ETHUSDT', tf: '1m', candle: bar(180_000) }));
  ws.terminate();
  await app.close();
});

test('replacing the minis set releases pairs that left', async () => {
  const { app, stream, connect } = setupMinis();
  const { ws } = await connect();
  ws.send(JSON.stringify({ type: 'subscribeMinis', pairs: [{ symbol: 'BTCUSDT', tf: '5m' }, { symbol: 'ETHUSDT', tf: '1m' }] }));
  await vi.waitFor(() => expect(stream.subscribe).toHaveBeenCalledTimes(2));
  ws.send(JSON.stringify({ type: 'subscribeMinis', pairs: [{ symbol: 'ETHUSDT', tf: '1m' }] }));
  await vi.waitFor(() => expect(stream.unsubscribe).toHaveBeenCalledWith(['btcusdt@kline_5m']));
  expect(stream.unsubscribe).toHaveBeenCalledTimes(1);
  ws.terminate();
  await app.close();
});

test('minis are capped at 24 pairs and unknown ones ignored', async () => {
  const symbols = Array.from({ length: 30 }, (_, i) => `C${i}USDT`);
  const { app, stream, connect } = setupMinis(symbols);
  const { ws } = await connect();
  const pairs = [{ symbol: 'NOPEUSDT', tf: '1m' }, { symbol: 'C0USDT', tf: '2h' }, ...symbols.map((symbol) => ({ symbol, tf: '1m' }))];
  ws.send(JSON.stringify({ type: 'subscribeMinis', pairs }));
  await vi.waitFor(() => expect(stream.subscribe).toHaveBeenCalledTimes(24));
  await new Promise((r) => setTimeout(r, 50));
  expect(stream.subscribe).toHaveBeenCalledTimes(24);
  ws.terminate();
  await app.close();
});

test('closing the socket releases minis but not another socket\'s chart', async () => {
  const { app, stream, connect } = setupMinis();
  const a = await connect();
  a.ws.send(JSON.stringify({ type: 'subscribeChart', symbol: 'BTCUSDT', tf: '5m' }));
  await vi.waitFor(() => expect(stream.subscribe).toHaveBeenCalled());
  const b = await connect();
  b.ws.send(JSON.stringify({ type: 'subscribeMinis', pairs: [{ symbol: 'BTCUSDT', tf: '5m' }] }));
  await new Promise((r) => setTimeout(r, 50));
  b.ws.terminate();
  await new Promise((r) => setTimeout(r, 50));
  expect(stream.unsubscribe).not.toHaveBeenCalledWith(['btcusdt@kline_5m']);
  a.ws.terminate();
  await vi.waitFor(() => expect(stream.unsubscribe).toHaveBeenCalledWith(['btcusdt@kline_5m']));
  await app.close();
});

test('duplicate pairs in one minis set take one reference', async () => {
  const { app, stream, connect } = setupMinis();
  const { ws } = await connect();
  ws.send(JSON.stringify({ type: 'subscribeMinis', pairs: [{ symbol: 'BTCUSDT', tf: '5m' }, { symbol: 'btcusdt', tf: '5m' }] }));
  await vi.waitFor(() => expect(stream.subscribe).toHaveBeenCalledTimes(1));
  ws.send(JSON.stringify({ type: 'subscribeMinis', pairs: [] }));
  await vi.waitFor(() => expect(stream.unsubscribe).toHaveBeenCalledTimes(1));
  await new Promise((r) => setTimeout(r, 50));
  expect(stream.unsubscribe).toHaveBeenCalledTimes(1);
  ws.terminate();
  await app.close();
});

test('a failed mini subscription is retried when the set is sent again', async () => {
  const { app, stream, rest, connect } = setupMinis();
  rest.fetchKlines.mockRejectedValueOnce(new Error('429'));
  const { ws } = await connect();
  const set = JSON.stringify({ type: 'subscribeMinis', pairs: [{ symbol: 'BTCUSDT', tf: '5m' }] });
  ws.send(set);
  await vi.waitFor(() => expect(rest.fetchKlines).toHaveBeenCalledTimes(1));
  await new Promise((r) => setTimeout(r, 50));
  expect(stream.subscribe).not.toHaveBeenCalled();
  ws.send(set);
  await vi.waitFor(() => expect(stream.subscribe).toHaveBeenCalledWith(['btcusdt@kline_5m']));
  ws.terminate();
  await app.close();
});


test('chart response has candles only, and no markup is pushed', async () => {
  const { app, stream } = setup();
  const body = (await app.inject({ url: '/api/chart?symbol=BTCUSDT&tf=15m' })).json();
  expect(Object.keys(body).sort()).toEqual(['candles', 'symbol', 'tf']);
  await app.ready();
  const msgs: ServerMsg[] = [];
  const ws = await app.injectWS('/ws', {}, { onInit: (c) => c.on('message', (d) => msgs.push(JSON.parse(String(d)))) });
  ws.send(JSON.stringify({ type: 'subscribeChart', symbol: 'BTCUSDT', tf: '1m' }));
  await vi.waitFor(() => expect(stream.subscribe).toHaveBeenCalledWith(['btcusdt@kline_1m']));
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: bar(180_000) });
  await vi.waitFor(() => expect(msgs.some((m) => m.type === 'bar')).toBe(true));
  expect(msgs.map((m) => m.type).sort()).toEqual(['bar', 'status']);
  ws.terminate();
  await app.close();
});

test('derivatives endpoint returns positioning of a known symbol', async () => {
  const stream = new FakeStream();
  const feed = new ChartFeed({ rest: { fetchKlines: vi.fn(async () => []) }, stream: stream as never, store: new CandleStore() });
  const status = new StatusTracker(stream as never, { pausedUntil: 0 });
  const d = { oi: 1, oiChange24h: 0.1, funding: 0.0001, nextFunding: null, lsAccounts: 1.2 };
  const get = vi.fn(async () => d);
  const app = buildApi({ feed, status, symbols: () => new Set(['BTCUSDT']), derivatives: { get } });
  const ok = await app.inject({ url: '/api/derivatives?symbol=btcusdt' });
  expect(ok.statusCode).toBe(200);
  expect(ok.json()).toEqual(d);
  expect(get).toHaveBeenCalledWith('BTCUSDT');
  expect((await app.inject({ url: '/api/derivatives?symbol=NOPE' })).statusCode).toBe(400);
});

test('liquidation-map endpoint returns the 5m history of a known symbol', async () => {
  const stream = new FakeStream();
  const feed = new ChartFeed({ rest: { fetchKlines: vi.fn(async () => []) }, stream: stream as never, store: new CandleStore() });
  const status = new StatusTracker(stream as never, { pausedUntil: 0 });
  const get = vi.fn(async () => [[0, 1, 2, 0.5, 1.5, 100]]);
  const app = buildApi({ feed, status, symbols: () => new Set(['BTCUSDT']), liq: { get } });
  const ok = await app.inject({ url: '/api/liqmap?symbol=btcusdt' });
  expect(ok.json()).toEqual({ symbol: 'BTCUSDT', bars: [[0, 1, 2, 0.5, 1.5, 100]] });
  expect((await app.inject({ url: '/api/liqmap?symbol=NOPE' })).statusCode).toBe(400);
});

describe('order book panel', () => {
  class FakeBook extends EventEmitter {
    subscribe = vi.fn();
    unsubscribe = vi.fn();
  }
  async function connectBook() {
    const stream = new FakeStream();
    const rest = { fetchKlines: vi.fn(async () => [bar(0)]) };
    const feed = new ChartFeed({ rest, stream: stream as never, store: new CandleStore() });
    const status = new StatusTracker(stream as never, { pausedUntil: 0 });
    const book = new FakeBook();
    const app = buildApi({ feed, status, symbols: () => new Set(['BTCUSDT', 'ETHUSDT']), book });
    await app.ready();
    const msgs: ServerMsg[] = [];
    const ws = await app.injectWS('/ws', {}, { onInit: (c) => c.on('message', (d) => msgs.push(JSON.parse(String(d)))) });
    return { app, book, ws, msgs };
  }

  test('subscribeBook follows one coin and forwards only its book and trades', async () => {
    const { app, book, ws, msgs } = await connectBook();
    ws.send(JSON.stringify({ type: 'subscribeBook', symbol: 'btcusdt' }));
    await vi.waitFor(() => expect(book.subscribe).toHaveBeenCalledWith('BTCUSDT'));
    book.emit('book', { symbol: 'ETHUSDT', tick: 0.01, bids: [], asks: [] });
    book.emit('book', { symbol: 'BTCUSDT', tick: 0.1, bids: [[99, 1]], asks: [[101, 2]] });
    book.emit('trades', 'BTCUSDT', [{ p: 100, q: 1, buy: true, t: 1 }]);
    await vi.waitFor(() => expect(msgs.filter((m) => m.type === 'trades')).toHaveLength(1));
    expect(msgs.filter((m) => m.type === 'book')).toEqual([{ type: 'book', symbol: 'BTCUSDT', tick: 0.1, bids: [[99, 1]], asks: [[101, 2]] }]);

    ws.send(JSON.stringify({ type: 'subscribeBook', symbol: 'ETHUSDT' }));
    await vi.waitFor(() => expect(book.unsubscribe).toHaveBeenCalledWith('BTCUSDT'));
    expect(book.subscribe).toHaveBeenLastCalledWith('ETHUSDT');
    ws.send(JSON.stringify({ type: 'unsubscribeBook' }));
    await vi.waitFor(() => expect(book.unsubscribe).toHaveBeenCalledWith('ETHUSDT'));
    ws.terminate();
    await app.close();
  });

  test('an unknown coin is ignored; closing the socket releases the book', async () => {
    const { app, book, ws } = await connectBook();
    ws.send(JSON.stringify({ type: 'subscribeBook', symbol: 'NOPEUSDT' }));
    ws.send(JSON.stringify({ type: 'subscribeBook', symbol: 'BTCUSDT' }));
    await vi.waitFor(() => expect(book.subscribe).toHaveBeenCalledTimes(1));
    expect(book.subscribe).toHaveBeenCalledWith('BTCUSDT');
    ws.terminate();
    await vi.waitFor(() => expect(book.unsubscribe).toHaveBeenCalledWith('BTCUSDT'));
    expect(book.listenerCount('book')).toBe(0);
    await app.close();
  });
});
