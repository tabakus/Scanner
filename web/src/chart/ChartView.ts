import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
} from 'lightweight-charts';
import type { Candle } from '@sm/shared';
import { pricePrecision, toCandle, toVolume } from './bars.ts';

const UP = '#26a69a';
const DOWN = '#ef5350';

/** Candles and a volume histogram in the bottom 20%. */
export class ChartView {
  readonly chart: IChartApi;
  readonly candles: ISeriesApi<'Candlestick'>;
  private readonly volume: ISeriesApi<'Histogram'>;
  private lastTime = 0;

  constructor(readonly el: HTMLElement) {
    this.chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#0b0e11' },
        textColor: '#848e9c',
        fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
        fontSize: 11,
      },
      // Quiet grid: faint horizontal lines only.
      grid: { vertLines: { visible: false }, horzLines: { color: 'rgba(43,49,57,0.45)' } },
      // Room on the right so the last candles do not sit on the price scale. A resize (the «Стакан» panel opening
      // beside the chart) keeps the time range, or the newest candles would slide off the right edge.
      timeScale: {
        timeVisible: true, secondsVisible: false, borderVisible: false, rightOffset: 12, barSpacing: 7,
        lockVisibleTimeRangeOnResize: true,
      },
      rightPriceScale: { borderVisible: false },
      crosshair: {
        mode: 0,
        vertLine: { color: 'rgba(132,142,156,0.4)', labelBackgroundColor: '#2b3139' },
        horzLine: { color: 'rgba(132,142,156,0.4)', labelBackgroundColor: '#2b3139' },
      },
    });
    this.candles = this.chart.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN,
    });
    this.candles.priceScale().applyOptions({ scaleMargins: { top: 0.05, bottom: 0.25 } });
    this.volume = this.chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: '' });
    this.volume.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
  }

  setData(candles: Candle[]): void {
    // Cheap coins (0.0037) need more than the default 2 decimals, or every scale label reads 0.00.
    const precision = pricePrecision(candles);
    this.candles.applyOptions({ priceFormat: { type: 'price', precision, minMove: 10 ** -precision } });
    // Dragging the price scale turns auto-scaling off and pins the previous coin's prices; a new chart
    // must fit its own candles, or they open off-screen.
    this.candles.priceScale().applyOptions({ autoScale: true });
    this.candles.setData(candles.map(toCandle));
    this.volume.setData(candles.map(toVolume));
    this.lastTime = candles.at(-1)?.time ?? 0;
    this.chart.timeScale().scrollToRealTime();
  }

  /** Applies a live bar (older bars are ignored). */
  update(bar: Candle): void {
    if (bar.time < this.lastTime) return;
    this.lastTime = bar.time;
    this.candles.update(toCandle(bar));
    this.volume.update(toVolume(bar));
  }
}
