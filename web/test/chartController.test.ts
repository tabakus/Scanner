import type { Candle, Markup, Timeframe } from '@sm/shared';
import { ChartController } from '../src/chart/chartController.ts';

const bar = (time: number): Candle => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1, closed: true });

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

type Resp = { candles: Candle[]; markup?: Markup };

function setup() {
  const requests: { symbol: string; tf: Timeframe; tol: number; stop: number; d: ReturnType<typeof deferred<Resp>> }[] = [];
  const view = { setData: vi.fn(), update: vi.fn(), setMarkup: vi.fn() };
  const subscribe = vi.fn();
  const ctl = new ChartController({
    fetchChart: (symbol, tf, tol, stop) => {
      const d = deferred<Resp>();
      requests.push({ symbol, tf, tol, stop, d });
      return d.promise;
    },
    view,
    subscribe,
    tol: () => 0.07,
    stop: () => 0.3,
  });
  return { ctl, view, subscribe, requests };
}

test('ignores stale chart response', async () => {
  const { ctl, view, requests } = setup();
  const first = ctl.openChart('BTCUSDT', '1m');
  const second = ctl.openChart('ETHUSDT', '1m');
  requests[1].d.resolve({ candles: [bar(2)] });
  await second;
  requests[0].d.resolve({ candles: [bar(1)] });
  await first;
  expect(view.setData).toHaveBeenCalledTimes(1);
  expect(view.setData).toHaveBeenCalledWith([bar(2)]);
});

test('subscribes to the opened chart', async () => {
  const { ctl, subscribe, requests } = setup();
  const p = ctl.openChart('BTCUSDT', '5m');
  requests[0].d.resolve({ candles: [] });
  await p;
  expect(subscribe).toHaveBeenCalledWith('BTCUSDT', '5m', 0.07, 0.3);
});

test('applies bars only for the current chart', async () => {
  const { ctl, view, requests } = setup();
  const p = ctl.openChart('BTCUSDT', '1m');
  requests[0].d.resolve({ candles: [bar(0)] });
  await p;
  ctl.onBar({ type: 'bar', symbol: 'ETHUSDT', tf: '1m', candle: bar(60_000) });
  ctl.onBar({ type: 'bar', symbol: 'BTCUSDT', tf: '5m', candle: bar(60_000) });
  ctl.onBar({ type: 'bar', symbol: 'BTCUSDT', tf: '1m', candle: bar(60_000) });
  expect(view.update).toHaveBeenCalledTimes(1);
  expect(view.update).toHaveBeenCalledWith(bar(60_000));
});

const MARKUP = { swings: [], liquidity: [], levels: [], fib: null, setups: [] };

test('applies markup from chart response; request and subscription carry the tolerance', async () => {
  const { ctl, view, subscribe, requests } = setup();
  const p = ctl.openChart('BTCUSDT', '5m');
  expect(subscribe).toHaveBeenCalledWith('BTCUSDT', '5m', 0.07, 0.3);
  expect(requests[0].tol).toBe(0.07);
  expect(requests[0].stop).toBe(0.3);
  requests[0].d.resolve({ candles: [bar(0)], markup: MARKUP });
  await p;
  expect(view.setMarkup).toHaveBeenCalledWith(MARKUP);
});

test('applies markup message only for the current chart', async () => {
  const { ctl, view, requests } = setup();
  const p = ctl.openChart('BTCUSDT', '5m');
  requests[0].d.resolve({ candles: [bar(0)], markup: MARKUP });
  await p;
  view.setMarkup.mockClear();
  ctl.onMarkup({ type: 'markup', symbol: 'ETHUSDT', tf: '5m', markup: MARKUP });
  ctl.onMarkup({ type: 'markup', symbol: 'BTCUSDT', tf: '5m', markup: MARKUP });
  expect(view.setMarkup).toHaveBeenCalledTimes(1);
  expect(view.setMarkup).toHaveBeenCalledWith(MARKUP);
});

test('requested reflects the last requested chart before it loads', async () => {
  const { ctl, requests } = setup();
  void ctl.openChart('BTCUSDT', '1m');
  expect(ctl.requested).toEqual({ symbol: 'BTCUSDT', tf: '1m' });
  expect(ctl.shown).toBeNull();
  void ctl.openChart('BTCUSDT', '15m');
  requests[1].d.resolve({ candles: [] });
  await vi.waitFor(() => expect(ctl.shown).toEqual({ symbol: 'BTCUSDT', tf: '15m' }));
});

test('error of a superseded request is ignored', async () => {
  const { ctl, view, requests } = setup();
  const first = ctl.openChart('BTCUSDT', '1m');
  const second = ctl.openChart('ETHUSDT', '1m');
  requests[0].d.reject(new Error('HTTP 500'));
  await expect(first).resolves.toBe(false);
  requests[1].d.resolve({ candles: [bar(2)] });
  await expect(second).resolves.toBe(true);
  expect(view.setData).toHaveBeenCalledWith([bar(2)]);
});

test('error of the latest request is thrown', async () => {
  const { ctl, requests } = setup();
  const p = ctl.openChart('NOPEUSDT', '1m');
  requests[0].d.reject(new Error('unknown symbol'));
  await expect(p).rejects.toThrow('unknown symbol');
});

test('drops bars that arrive before history loads', async () => {
  const { ctl, view, requests } = setup();
  const p = ctl.openChart('BTCUSDT', '1m');
  ctl.onBar({ type: 'bar', symbol: 'BTCUSDT', tf: '1m', candle: bar(60_000) });
  requests[0].d.resolve({ candles: [bar(0)] });
  await p;
  expect(view.update).not.toHaveBeenCalled();
});
