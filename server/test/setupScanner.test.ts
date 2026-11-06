import { EventEmitter } from 'node:events';
import type { BreakoutSetup, Candle, Markup, Timeframe } from '@sm/shared';
import { SetupScanner } from '../src/setupScanner.ts';

const bar = (time: number, closed = true): Candle => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1, closed });

class FakeFeed extends EventEmitter {
  load = vi.fn(async (_s: string, _tf: Timeframe) => [bar(0)]);
  release = vi.fn();
  candles = vi.fn((_s: string, _tf: Timeframe) => [bar(0)]);
}

const setup = (dir: 'up' | 'down'): BreakoutSetup => ({
  dir, status: 'waiting', level: 1, levelKind: 'излом', strong: false, time: 0, entry: 1, stop: 1, take: 1, risk: 1,
  technicalStop: false, reasons: [],
});

function make(opts: { graceMs?: number; retryMs?: number } = {}) {
  const feed = new FakeFeed();
  const result = new Map<string, BreakoutSetup[]>();
  let currentSymbol = '';
  feed.candles.mockImplementation((s: string) => {
    currentSymbol = s;
    return [bar(0)];
  });
  const analyze = vi.fn((_c: readonly Candle[], _tf: Timeframe, _s: unknown, _ctx: unknown) =>
    ({ swings: [], liquidity: [], levels: [], fib: null, setups: result.get(currentSymbol) ?? [] }) as Markup);
  const scanner = new SetupScanner({ feed, analyze, graceMs: opts.graceMs ?? 0, retryMs: opts.retryMs ?? 5 });
  const updates: unknown[] = [];
  scanner.on('update', (u) => updates.push(u));
  return { feed, scanner, analyze, result, updates };
}

const settle = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const calls = (fn: { mock: { calls: unknown[][] } }) => fn.mock.calls.map((c) => c.join(':')).sort();

test('loads tf, 4h and 1d for every symbol', async () => {
  const { feed, scanner } = make();
  scanner.setSymbols(['BTCUSDT', 'ETHUSDT']);
  await settle();
  expect(calls(feed.load)).toEqual(['BTCUSDT:1d', 'BTCUSDT:4h', 'BTCUSDT:5m', 'ETHUSDT:1d', 'ETHUSDT:4h', 'ETHUSDT:5m']);
});

test('recomputes on a closed bar and emits only changes', async () => {
  const { feed, scanner, result, updates, analyze } = make();
  scanner.setSymbols(['BTCUSDT']);
  await settle();
  result.set('BTCUSDT', [setup('up')]);
  feed.emit('bar', { symbol: 'BTCUSDT', tf: '5m', candle: bar(300_000, false) });
  await settle();
  expect(scanner.current.items).toEqual([]);
  feed.emit('bar', { symbol: 'BTCUSDT', tf: '5m', candle: bar(300_000) });
  await settle();
  expect(updates.at(-1)).toEqual({ tf: '5m', items: [{ symbol: 'BTCUSDT', dir: 'up', status: 'waiting' }] });
  const n = updates.length;
  feed.emit('bar', { symbol: 'BTCUSDT', tf: '5m', candle: bar(600_000) });
  await settle();
  expect(updates).toHaveLength(n);
  expect(analyze.mock.calls.at(-1)![3]).toMatchObject({ tolPct: 0.05, stopPct: 0.2 });
});

test('bars of tf, 4h and 1d closing together recompute a coin once', async () => {
  const { feed, scanner, analyze } = make();
  scanner.setSymbols(['BTCUSDT']);
  await settle();
  const before = analyze.mock.calls.length;
  for (const tf of ['5m', '4h', '1d'] as const) feed.emit('bar', { symbol: 'BTCUSDT', tf, candle: bar(86_400_000) });
  await settle();
  expect(analyze.mock.calls.length - before).toBe(1);
});

test('a history reset recomputes the coin', async () => {
  const { feed, scanner, result } = make();
  scanner.setSymbols(['BTCUSDT']);
  await settle();
  result.set('BTCUSDT', [setup('down')]);
  feed.emit('reset', 'BTCUSDT', '5m');
  await settle();
  expect(scanner.current.items).toEqual([{ symbol: 'BTCUSDT', dir: 'down', status: 'waiting' }]);
});

test('releases symbols that left the list after the grace period', async () => {
  const { feed, scanner, result } = make({ graceMs: 30 });
  result.set('ETHUSDT', [setup('down')]);
  scanner.setSymbols(['BTCUSDT', 'ETHUSDT']);
  await settle();
  expect(scanner.current.items.map((i) => i.symbol)).toEqual(['ETHUSDT']);
  scanner.setSymbols(['BTCUSDT']);
  expect(scanner.current.items).toEqual([]);
  await settle();
  expect(feed.release).not.toHaveBeenCalled();
  await settle(40);
  expect(calls(feed.release)).toEqual(['ETHUSDT:1d', 'ETHUSDT:4h', 'ETHUSDT:5m']);
});

test('a coin back within the grace period is not reloaded', async () => {
  const { feed, scanner } = make({ graceMs: 50 });
  scanner.setSymbols(['BTCUSDT']);
  await settle();
  scanner.setSymbols([]);
  scanner.setSymbols(['BTCUSDT']);
  await settle(70);
  expect(feed.release).not.toHaveBeenCalled();
  expect(feed.load).toHaveBeenCalledTimes(3);
});

test('changing tf swaps only the working pair; 4h and 1d stay', async () => {
  const { feed, scanner, analyze } = make();
  scanner.setSymbols(['BTCUSDT']);
  await settle();
  scanner.configure({ tf: '15m', tol: 0.1, stop: 0.3 });
  await settle();
  expect(calls(feed.release)).toEqual(['BTCUSDT:5m']);
  expect(calls(feed.load)).toEqual(['BTCUSDT:15m', 'BTCUSDT:1d', 'BTCUSDT:4h', 'BTCUSDT:5m']);
  expect(scanner.current.tf).toBe('15m');
  expect(analyze.mock.calls.at(-1)![3]).toMatchObject({ tolPct: 0.1, stopPct: 0.3 });
});

test('a failed load is retried', async () => {
  const { feed, scanner, result } = make({ retryMs: 10 });
  result.set('BTCUSDT', [setup('up')]);
  scanner.on('error', () => {});
  feed.load.mockRejectedValueOnce(new Error('429'));
  scanner.setSymbols(['BTCUSDT']);
  await settle(40);
  expect(scanner.current.items).toEqual([{ symbol: 'BTCUSDT', dir: 'up', status: 'waiting' }]);
});

test('the same settings again change nothing', async () => {
  const { feed, scanner } = make();
  scanner.setSymbols(['BTCUSDT']);
  await settle();
  scanner.configure({ tf: '5m', tol: 0.05, stop: 0.2 });
  await settle();
  expect(feed.release).not.toHaveBeenCalled();
});
