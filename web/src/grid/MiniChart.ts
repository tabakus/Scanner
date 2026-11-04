import { CandlestickSeries, ColorType, HistogramSeries, createChart, type IChartApi, type ISeriesApi } from 'lightweight-charts';
import type { Candle } from '@sm/shared';
import { pricePrecision, toCandle, toVolume } from '../chart/bars.ts';

const UP = '#26a69a';
const DOWN = '#ef5350';

/** A small static chart for a grid card: candles, volume, last-price line; the wheel scrolls the page. */
export class MiniChart {
  private readonly chart: IChartApi;
  private readonly candles: ISeriesApi<'Candlestick'>;
  private readonly volume: ISeriesApi<'Histogram'>;
  private lastTime = 0;

  constructor(el: HTMLElement) {
    this.chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#0b0e11' },
        textColor: '#848e9c',
        fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
        fontSize: 10,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: 'rgba(43,49,57,0.35)' } },
      timeScale: { timeVisible: true, secondsVisible: false, borderVisible: false, rightOffset: 4 },
      rightPriceScale: { borderVisible: false },
      crosshair: { vertLine: { visible: false, labelVisible: false }, horzLine: { visible: false, labelVisible: false } },
      handleScroll: false,
      handleScale: false,
    });
    this.candles = this.chart.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN,
      lastValueVisible: true, priceLineVisible: true, priceLineStyle: 2,
    });
    this.candles.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.22 } });
    this.volume = this.chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' }, priceScaleId: '', lastValueVisible: false, priceLineVisible: false,
    });
    this.volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  }

  setData(candles: Candle[]): void {
    const precision = pricePrecision(candles);
    this.candles.applyOptions({ priceFormat: { type: 'price', precision, minMove: 10 ** -precision } });
    this.candles.setData(candles.map(toCandle));
    this.volume.setData(candles.map(toVolume));
    this.lastTime = candles.at(-1)?.time ?? 0;
    this.chart.timeScale().fitContent();
  }

  /** Applies a live bar (older bars are ignored). */
  update(bar: Candle): void {
    if (bar.time < this.lastTime) return;
    this.lastTime = bar.time;
    this.candles.update(toCandle(bar));
    this.volume.update(toVolume(bar));
  }

  destroy(): void {
    this.chart.remove();
  }
}
