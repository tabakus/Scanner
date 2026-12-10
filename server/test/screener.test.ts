import type { ScreenerRow } from '@sm/shared';
import type { Ticker24h } from '../src/binance/rest.ts';
import { buildRows, Screener } from '../src/screener.ts';

const ticker = (symbol: string, quoteVolume: number, over: Partial<Ticker24h> = {}): Ticker24h => ({
  symbol, quoteVolume, lastPrice: 100, priceChangePercent: 2.5, highPrice: 110, lowPrice: 100, count: 5000, ...over,
});

test('keeps tradable coins with 24h turnover from $150M, biggest first', () => {
  const rows = buildRows(
    [ticker('ETHUSDT', 200e6), ticker('LOWUSDT', 149e6), ticker('BTCUSDT', 900e6), ticker('OLDUSDT', 500e6), ticker('EDGEUSDT', 150e6)],
    new Set(['BTCUSDT', 'ETHUSDT', 'LOWUSDT', 'EDGEUSDT']),
    150e6,
  );
  expect(rows.map((r) => r.symbol)).toEqual(['BTCUSDT', 'ETHUSDT', 'EDGEUSDT']);
});

test('row columns: 24h change, volatility (high − low) / low, trades', () => {
  const [row] = buildRows([ticker('BTCUSDT', 200e6, { priceChangePercent: -3.1, highPrice: 105, lowPrice: 84, count: 777 })], new Set(['BTCUSDT']), 150e6);
  expect(row).toEqual<ScreenerRow>({ symbol: 'BTCUSDT', price: 100, quoteVolume: 200e6, changePct: -3.1, volatilityPct: 25, trades: 777 });
});

test('zero low does not divide by zero', () => {
  const [row] = buildRows([ticker('XUSDT', 200e6, { lowPrice: 0 })], new Set(['XUSDT']), 150e6);
  expect(row.volatilityPct).toBe(0);
});

describe('Screener', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(tickers: Ticker24h[] = [ticker('BTCUSDT', 300e6), ticker('LOWUSDT', 10e6)]) {
    const rest = {
      fetchSymbols: vi.fn(async () => ['BTCUSDT', 'LOWUSDT', 'NEWUSDT']),
      fetchTickers24h: vi.fn(async () => tickers),
    };
    const screener = new Screener({ rest, pollMs: 10_000 });
    const updates: ScreenerRow[][] = [];
    screener.on('update', (rows) => updates.push(rows));
    screener.on('error', () => {});
    return { screener, rest, updates, tickers };
  }

  test('first list on start, then refreshed every poll', async () => {
    const { screener, rest, updates, tickers } = setup();
    await screener.start();
    expect(screener.rows.map((r) => r.symbol)).toEqual(['BTCUSDT', 'LOWUSDT']); // no turnover floor by default
    expect(screener.tradable.has('NEWUSDT')).toBe(true);
    tickers.push(ticker('NEWUSDT', 400e6));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(updates.at(-1)!.map((r) => r.symbol)).toEqual(['NEWUSDT', 'BTCUSDT', 'LOWUSDT']);
    expect(rest.fetchSymbols).toHaveBeenCalledTimes(1);
    screener.stop();
  });

  test('exchange info is refreshed hourly', async () => {
    const { screener, rest } = setup();
    await screener.start();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(rest.fetchSymbols).toHaveBeenCalledTimes(2);
    screener.stop();
  });

  test('start retries until the first request works', async () => {
    const { screener, rest } = setup();
    rest.fetchTickers24h.mockRejectedValueOnce(new Error('network'));
    const started = screener.start();
    await vi.advanceTimersByTimeAsync(10_000);
    await started;
    expect(screener.rows).toHaveLength(2);
    screener.stop();
  });

  test('a failed refresh keeps the last rows and keeps polling', async () => {
    const { screener, rest } = setup();
    await screener.start();
    rest.fetchTickers24h.mockRejectedValueOnce(new Error('429'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(screener.rows).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(rest.fetchTickers24h).toHaveBeenCalledTimes(3);
    screener.stop();
  });
});
