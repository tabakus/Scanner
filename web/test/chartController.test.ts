import type { Candle, Timeframe } from '@sm/shared';
import { ChartController } from '../src/chart/chartController.ts';

const bar = (time: number): Candle => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1, closed: true });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function setup() {
  const requests: { symbol: string; tf: Timeframe; d: ReturnType<typeof deferred<{ candles: Candle[] }>> }[] = [];
  const view = { setData: vi.fn(), update: vi.fn() };
  const subscribe = vi.fn();
  const ctl = new ChartController({
    fetchChart: (symbol, tf) => {
      const d = deferred<{ candles: Candle[] }>();
      requests.push({ symbol, tf, d });
      return d.promise;
    },
    view,
    subscribe,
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
  expect(subscribe).toHaveBeenCalledWith('BTCUSDT', '5m');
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

test('drops bars that arrive before history loads', async () => {
  const { ctl, view, requests } = setup();
  const p = ctl.openChart('BTCUSDT', '1m');
  ctl.onBar({ type: 'bar', symbol: 'BTCUSDT', tf: '1m', candle: bar(60_000) });
  requests[0].d.resolve({ candles: [bar(0)] });
  await p;
  expect(view.update).not.toHaveBeenCalled();
});
