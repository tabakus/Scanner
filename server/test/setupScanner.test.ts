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

function make() {
  const feed = new FakeFeed();
  const result = new Map<string, BreakoutSetup[]>();
  const analyze = vi.fn((_c: readonly Candle[], _tf: Timeframe, _s: unknown, _ctx: unknown) =>
    ({ swings: [], liquidity: [], levels: [], fib: null, setups: [] }) as Markup);
  const scanner = new SetupScanner({ feed, analyze: (c, tf, s, ctx) => ({ ...analyze(c, tf, s, ctx), setups: result.get(currentSymbol) ?? [] }) });
  let currentSymbol = '';
  feed.candles.mockImplementation((s: string) => {
    currentSymbol = s;
    return [bar(0)];
  });
  const updates: unknown[] = [];
  scanner.on('update', (u) => updates.push(u));
  return { feed, scanner, analyze, result, updates };
}

const settle = () => new Promise((r) => setTimeout(r, 10));

test('loads tf, 4h and 1d for every symbol', async () => {
  const { feed, scanner } = make();
  scanner.setSymbols(['BTCUSDT', 'ETHUSDT']);
  await settle();
  expect(feed.load.mock.calls.map((c) => c.join(':')).sort()).toEqual(
    ['BTCUSDT:1d', 'BTCUSDT:4h', 'BTCUSDT:5m', 'ETHUSDT:1d', 'ETHUSDT:4h', 'ETHUSDT:5m'],
  );
});

test('recomputes on a closed bar and emits only changes', async () => {
  const { feed, scanner, result, updates, analyze } = make();
  scanner.setSymbols(['BTCUSDT']);
  await settle();
  result.set('BTCUSDT', [setup('up')]);
  feed.emit('bar', { symbol: 'BTCUSDT', tf: '5m', candle: bar(300_000, false) });
  expect(updates.at(-1)).not.toEqual({ tf: '5m', items: [{ symbol: 'BTCUSDT', dir: 'up', status: 'waiting' }] });
  feed.emit('bar', { symbol: 'BTCUSDT', tf: '5m', candle: bar(300_000) });
  expect(updates.at(-1)).toEqual({ tf: '5m', items: [{ symbol: 'BTCUSDT', dir: 'up', status: 'waiting' }] });
  const n = updates.length;
  feed.emit('bar', { symbol: 'BTCUSDT', tf: '5m', candle: bar(600_000) });
  expect(updates).toHaveLength(n);
  expect(scanner.current).toEqual({ tf: '5m', items: [{ symbol: 'BTCUSDT', dir: 'up', status: 'waiting' }] });
  expect(analyze.mock.calls.at(-1)![3]).toMatchObject({ tolPct: 0.05, stopPct: 0.2 });
});

test('releases symbols that left the list', async () => {
  const { feed, scanner, result } = make();
  result.set('ETHUSDT', [setup('down')]);
  scanner.setSymbols(['BTCUSDT', 'ETHUSDT']);
  await settle();
  expect(scanner.current.items.map((i) => i.symbol)).toEqual(['ETHUSDT']);
  scanner.setSymbols(['BTCUSDT']);
  await settle();
  expect(feed.release.mock.calls.map((c) => c.join(':')).sort()).toEqual(['ETHUSDT:1d', 'ETHUSDT:4h', 'ETHUSDT:5m']);
  expect(scanner.current.items).toEqual([]);
});

test('changing tf releases the old pairs and loads the new ones', async () => {
  const { feed, scanner, analyze } = make();
  scanner.setSymbols(['BTCUSDT']);
  await settle();
  scanner.configure({ tf: '15m', tol: 0.1, stop: 0.3 });
  await settle();
  expect(feed.release.mock.calls.map((c) => c.join(':')).sort()).toEqual(['BTCUSDT:1d', 'BTCUSDT:4h', 'BTCUSDT:5m']);
  expect(feed.load.mock.calls.map((c) => c.join(':'))).toContain('BTCUSDT:15m');
  expect(scanner.current.tf).toBe('15m');
  expect(analyze.mock.calls.at(-1)![3]).toMatchObject({ tolPct: 0.1, stopPct: 0.3 });
});

test('the same settings again change nothing', async () => {
  const { feed, scanner } = make();
  scanner.setSymbols(['BTCUSDT']);
  await settle();
  scanner.configure({ tf: '5m', tol: 0.05, stop: 0.2 });
  await settle();
  expect(feed.release).not.toHaveBeenCalled();
});
