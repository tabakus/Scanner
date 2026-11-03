import { EventEmitter } from 'node:events';
import type { Candle, ScreenerRow, Timeframe } from '@sm/shared';
import { tfToMs } from '@sm/shared';
import { Screener } from '../src/screener.ts';

class FakeStream extends EventEmitter {
  subscribe = vi.fn();
  unsubscribe = vi.fn();
}

const flat = (tf: Timeframe, n: number, end: number): Candle[] =>
  Array.from({ length: n }, (_, i) => ({
    time: end - (n - i) * tfToMs(tf), open: 100, high: 100.5, low: 99.5, close: 100, volume: 1, closed: true,
  }));

function setup(tickers = [{ symbol: 'BTCUSDT', quoteVolume: 150e6, lastPrice: 100 }, { symbol: 'LOWUSDT', quoteVolume: 60e6, lastPrice: 1 }]) {
  const stream = new FakeStream();
  const t0 = 1_800_000_000_000 - (1_800_000_000_000 % 3_600_000);
  const rest = {
    fetchSymbols: vi.fn(async () => tickers.map((t) => t.symbol)),
    fetchTickers24h: vi.fn(async () => tickers),
    fetchKlines: vi.fn(async (_s: string, tf: Timeframe, o?: { limit?: number }) => flat(tf, o?.limit ?? 500, t0)),
    fetchOpenInterest: vi.fn(async () => 1000),
    fetchFunding: vi.fn(async () => new Map([['BTCUSDT', 0.0001]])),
  };
  vi.setSystemTime(t0);
  const screener = new Screener({ rest, stream: stream as never });
  const updates: ScreenerRow[][] = [];
  screener.on('update', (rows) => updates.push(rows));
  screener.on('error', () => {});
  return { screener, stream, rest, updates, setTickers: (t: typeof tickers) => tickers.splice(0, tickers.length, ...t) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('selects liquid USDT perpetuals by quote volume', async () => {
  const { screener } = setup();
  await screener.start();
  expect(screener.rows.map((r) => r.symbol)).toEqual(['BTCUSDT']);
  screener.stop();
});

test('subscribes to 1m klines and backfills history', async () => {
  const { screener, stream, rest } = setup();
  await screener.start();
  expect(stream.subscribe).toHaveBeenCalledWith(['btcusdt@kline_1m']);
  await vi.waitFor(() => expect(rest.fetchKlines).toHaveBeenCalledWith('BTCUSDT', '1m', { limit: 1440 }));
  await vi.waitFor(() => expect(rest.fetchKlines.mock.calls.map((c) => c[1])).toEqual(['1m', '5m', '15m', '1h', '1d']));
  screener.stop();
});

test('recomputes and emits rows every minute', async () => {
  const { screener, updates } = setup();
  await screener.start();
  await vi.advanceTimersByTimeAsync(62_000);
  expect(updates.length).toBeGreaterThan(0);
  const [row] = updates.at(-1)!;
  expect(row).toMatchObject({ symbol: 'BTCUSDT', status: 'ready', funding: 0.0001 });
  expect(typeof row.score).toBe('number');
  screener.stop();
});

test('keeps rows when OI polling fails', async () => {
  const { screener, rest, updates } = setup();
  rest.fetchOpenInterest.mockRejectedValue(new Error('429'));
  await screener.start();
  await vi.advanceTimersByTimeAsync(62_000);
  expect(updates.at(-1)![0]).toMatchObject({ symbol: 'BTCUSDT', status: 'ready', oiChg1h: null });
  screener.stop();
});

test('drops symbols that leave the universe', async () => {
  const { screener, stream, setTickers } = setup([
    { symbol: 'BTCUSDT', quoteVolume: 150e6, lastPrice: 100 }, { symbol: 'XXXUSDT', quoteVolume: 120e6, lastPrice: 1 },
  ]);
  await screener.start();
  expect(screener.rows.map((r) => r.symbol).sort()).toEqual(['BTCUSDT', 'XXXUSDT']);
  setTickers([{ symbol: 'BTCUSDT', quoteVolume: 150e6, lastPrice: 100 }]);
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(stream.unsubscribe).toHaveBeenCalledWith(['xxxusdt@kline_1m']);
  expect(screener.rows.map((r) => r.symbol)).toEqual(['BTCUSDT']);
  screener.stop();
});

test('live 1m bars update the 5m candle too', async () => {
  const { screener, stream } = setup();
  await screener.start();
  await vi.advanceTimersByTimeAsync(5_000);
  const now = Date.now();
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: { time: now, open: 100, high: 130, low: 99, close: 120, volume: 5, closed: false } });
  expect(screener.candles('BTCUSDT', '5m').at(-1)).toMatchObject({ time: now - (now % 300_000), high: 130 });
  screener.stop();
});

test('live 1m bars update the 15m candle of the screener store', async () => {
  const { screener, stream } = setup();
  await screener.start();
  await vi.advanceTimersByTimeAsync(5_000);
  const now = Date.now();
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: { time: now, open: 100, high: 130, low: 99, close: 120, volume: 5, closed: false } });
  const m15 = screener.candles('BTCUSDT', '15m');
  expect(m15.at(-1)).toMatchObject({ time: now - (now % 900_000), high: 130, close: 120, closed: false });
  screener.stop();
});

test('samples each coin once a minute and keeps an hour of OI for the 1h change', async () => {
  const { screener, rest, updates } = setup();
  let oi = 1000;
  rest.fetchOpenInterest.mockImplementation(async () => (oi += 10));
  await screener.start();
  await vi.advanceTimersByTimeAsync(61 * 60_000 + 5_000);
  expect(rest.fetchOpenInterest.mock.calls.length).toBeGreaterThanOrEqual(60);
  expect(rest.fetchOpenInterest.mock.calls.length).toBeLessThanOrEqual(64);
  expect(updates.at(-1)![0].oiChg1h).not.toBeNull();
  screener.stop();
});

test('refetches history after a stream reconnect', async () => {
  const { screener, stream, rest } = setup();
  await screener.start();
  await vi.advanceTimersByTimeAsync(5_000);
  rest.fetchKlines.mockClear();
  stream.emit('reconnected');
  await vi.advanceTimersByTimeAsync(1_000);
  expect(rest.fetchKlines.mock.calls.map((c) => [c[0], c[1]])).toEqual([
    ['BTCUSDT', '1m'], ['BTCUSDT', '5m'], ['BTCUSDT', '15m'], ['BTCUSDT', '1h'], ['BTCUSDT', '1d'],
  ]);
  screener.stop();
});

test('a gap in live 1m bars marks the coin loading and refetches it', async () => {
  const { screener, stream, rest } = setup();
  let release!: () => void;
  await screener.start();
  await vi.advanceTimersByTimeAsync(5_000);
  const real = rest.fetchKlines.getMockImplementation()!;
  rest.fetchKlines.mockImplementationOnce((...args) => new Promise((r) => (release = () => r(real(...args)))));
  const last = screener.candles('BTCUSDT', '1m').at(-1)!;
  stream.emit('kline', { symbol: 'BTCUSDT', tf: '1m', candle: { ...last, time: last.time + 10 * 60_000, closed: false } });
  await vi.advanceTimersByTimeAsync(62_000);
  expect(screener.rows[0]).toMatchObject({ symbol: 'BTCUSDT', status: 'loading' });
  release();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(screener.rows[0].status).toBe('ready');
  screener.stop();
});

test('start retries the coin selection when the first request fails', async () => {
  const { screener, rest } = setup();
  rest.fetchTickers24h.mockRejectedValueOnce(new Error('network'));
  await expect(screener.start()).resolves.toBeUndefined();
  expect(screener.rows).toEqual([]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(screener.rows.map((r) => r.symbol)).toEqual(['BTCUSDT']);
  screener.stop();
});

test('exposes the tradable symbols of the latest exchange info', async () => {
  const { screener, rest } = setup();
  await screener.start();
  expect(screener.tradable.has('BTCUSDT')).toBe(true);
  rest.fetchSymbols.mockResolvedValue(['BTCUSDT', 'LOWUSDT', 'NEWUSDT']);
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(screener.tradable.has('NEWUSDT')).toBe(true);
  screener.stop();
});
