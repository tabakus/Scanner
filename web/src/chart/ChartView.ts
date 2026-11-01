import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
} from 'lightweight-charts';
import type { Candle } from '@sm/shared';
import { toChartTime } from './bars.ts';

const UP = '#26a69a';
const DOWN = '#ef5350';

/** Candles plus a volume histogram on its own scale in the bottom 20%. */
export class ChartView {
  readonly chart: IChartApi;
  readonly candles: ISeriesApi<'Candlestick'>;
  private readonly volume: ISeriesApi<'Histogram'>;

  constructor(el: HTMLElement) {
    this.chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: '#0b0e11' }, textColor: '#b7bdc6' },
      grid: { vertLines: { color: '#1b2028' }, horzLines: { color: '#1b2028' } },
      timeScale: { timeVisible: true, secondsVisible: false, borderColor: '#2b3139' },
      rightPriceScale: { borderColor: '#2b3139' },
      crosshair: { mode: 0 },
    });
    this.candles = this.chart.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN,
    });
    this.candles.priceScale().applyOptions({ scaleMargins: { top: 0.05, bottom: 0.25 } });
    this.volume = this.chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: '' });
    this.volume.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
  }

  setData(candles: Candle[]): void {
    this.candles.setData(candles.map(toCandle));
    this.volume.setData(candles.map(toVolume));
    this.chart.timeScale().scrollToRealTime();
  }

  update(bar: Candle): void {
    this.candles.update(toCandle(bar));
    this.volume.update(toVolume(bar));
  }
}

const toCandle = (c: Candle) => ({ time: toChartTime(c.time), open: c.open, high: c.high, low: c.low, close: c.close });
const toVolume = (c: Candle) => ({
  time: toChartTime(c.time),
  value: c.volume,
  color: c.close >= c.open ? 'rgba(38,166,154,0.5)' : 'rgba(239,83,80,0.5)',
});
