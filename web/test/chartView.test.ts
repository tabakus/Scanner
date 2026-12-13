import type { Candle } from '@sm/shared';

// The chart library needs a DOM; a fake records what the view asks of the candle price scale.
const scaleOptions: Record<string, unknown>[] = [];
let chartOptions: { timeScale?: Record<string, unknown> } = {};
vi.mock('lightweight-charts', () => {
  const series = () => ({
    priceScale: () => ({ applyOptions: (o: Record<string, unknown>) => scaleOptions.push(o) }),
    applyOptions: vi.fn(),
    setData: vi.fn(),
    update: vi.fn(),
  });
  return {
    CandlestickSeries: {},
    HistogramSeries: {},
    ColorType: { Solid: 'solid' },
    createChart: (_el: unknown, o: typeof chartOptions) => ((chartOptions = o), { addSeries: series, timeScale: () => ({ scrollToRealTime: vi.fn() }) }),
  };
});

const { ChartView } = await import('../src/chart/ChartView.ts');

const bar = (time: number, price: number): Candle => ({ time, open: price, high: price, low: price, close: price, volume: 1, closed: true });

test('a new coin turns price auto-scaling back on, so its candles are in view', () => {
  const view = new ChartView({} as HTMLElement);
  scaleOptions.length = 0;
  view.setData([bar(0, 3.1), bar(60_000, 3.2)]);
  expect(scaleOptions).toContainEqual(expect.objectContaining({ autoScale: true }));
});

test('a narrower chart (the order book panel opened) keeps its time range, so the latest candles stay in view', () => {
  new ChartView({} as HTMLElement);
  expect(chartOptions.timeScale).toMatchObject({ lockVisibleTimeRangeOnResize: true });
});
