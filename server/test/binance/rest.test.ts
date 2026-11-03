import { BinanceRest, RateLimitError, klinesWeight } from '../../src/binance/rest.ts';

function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...init.headers },
  });
}

const KLINE = [1700000000000, '1.0', '2.0', '0.5', '1.5', '100', 1700000059999, '150', 10, '50', '75', '0'];

afterEach(() => vi.useRealTimers());

test('parses kline arrays', async () => {
  const urls: string[] = [];
  const fetch = vi.fn(async (url: string | URL | Request) => {
    urls.push(String(url));
    return jsonResponse([KLINE]);
  });
  const rest = new BinanceRest({ fetch: fetch as typeof globalThis.fetch, now: () => 1800000000000 });
  const candles = await rest.fetchKlines('BTCUSDT', '15m');
  expect(candles).toEqual([
    { time: 1700000000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100, closed: true },
  ]);
  expect(urls[0]).toContain('/fapi/v1/klines?symbol=BTCUSDT&interval=15m&limit=500');
});

test('marks candle with future close time as not closed', async () => {
  const fetch = async () => jsonResponse([KLINE]);
  const rest = new BinanceRest({ fetch: fetch as typeof globalThis.fetch, now: () => 1700000030000 });
  const [c] = await rest.fetchKlines('BTCUSDT', '1m');
  expect(c.closed).toBe(false);
});

test('tracks used weight from header', async () => {
  const fetch = async () => jsonResponse([], { headers: { 'x-mbx-used-weight-1m': '1234' } });
  const rest = new BinanceRest({ fetch: fetch as typeof globalThis.fetch });
  await rest.fetchKlines('BTCUSDT', '1m');
  expect(rest.usedWeight).toBe(1234);
});

test('waits when weight above 1800', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:10Z'));
  const fetch = vi.fn(async () => jsonResponse([], { headers: { 'x-mbx-used-weight-1m': '1850' } }));
  const rest = new BinanceRest({ fetch: fetch as typeof globalThis.fetch });
  await rest.fetchKlines('BTCUSDT', '1m');
  expect(fetch).toHaveBeenCalledTimes(1);

  const pending = rest.fetchKlines('BTCUSDT', '1m');
  await vi.advanceTimersByTimeAsync(49_000);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1_100);
  await pending;
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('pauses after 429 using Retry-After', async () => {
  let now = 1_000_000;
  const fetch = vi.fn(async () => jsonResponse({ code: -1003 }, { status: 429, headers: { 'retry-after': '30' } }));
  const rest = new BinanceRest({ fetch: fetch as typeof globalThis.fetch, now: () => now });
  await expect(rest.fetchKlines('BTCUSDT', '1m')).rejects.toBeInstanceOf(RateLimitError);
  expect(rest.pausedUntil).toBe(1_000_000 + 30_000);

  now += 10_000;
  await expect(rest.fetchKlines('BTCUSDT', '1m')).rejects.toBeInstanceOf(RateLimitError);
  expect(fetch).toHaveBeenCalledTimes(1);

  now += 25_000;
  expect(rest.pausedUntil).toBe(0);
});

test('klinesWeight', () => {
  expect(klinesWeight(99)).toBe(1);
  expect(klinesWeight(100)).toBe(2);
  expect(klinesWeight(500)).toBe(5);
  expect(klinesWeight(1000)).toBe(5);
  expect(klinesWeight(1500)).toBe(10);
});

function restWith(body: unknown, urls: string[] = []) {
  const fetch = async (url: string | URL | Request) => {
    urls.push(String(url));
    return jsonResponse(body);
  };
  return new BinanceRest({ fetch: fetch as typeof globalThis.fetch });
}

test('fetchTickers24h parses numbers', async () => {
  const urls: string[] = [];
  const rest = restWith([{ symbol: 'BTCUSDT', quoteVolume: '123456789.5', lastPrice: '78000.1', volume: '1' }], urls);
  expect(await rest.fetchTickers24h()).toEqual([{ symbol: 'BTCUSDT', quoteVolume: 123456789.5, lastPrice: 78000.1 }]);
  expect(urls[0]).toContain('/fapi/v1/ticker/24hr');
});

test('fetchOpenInterest returns the open interest', async () => {
  const urls: string[] = [];
  const rest = restWith({ symbol: 'ETHUSDT', openInterest: '1500.25', time: 1 }, urls);
  expect(await rest.fetchOpenInterest('ETHUSDT')).toBe(1500.25);
  expect(urls[0]).toContain('/fapi/v1/openInterest?symbol=ETHUSDT');
});

test('fetchFunding maps symbol to rate', async () => {
  const urls: string[] = [];
  const rest = restWith([
    { symbol: 'BTCUSDT', lastFundingRate: '0.00010000' },
    { symbol: 'ETHUSDT', lastFundingRate: '-0.00025' },
  ], urls);
  expect(await rest.fetchFunding()).toEqual(new Map([['BTCUSDT', 0.0001], ['ETHUSDT', -0.00025]]));
  expect(urls[0]).toContain('/fapi/v1/premiumIndex');
});
