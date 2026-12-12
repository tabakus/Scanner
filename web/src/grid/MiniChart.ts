import {
  CandlestickSeries, ColorType, HistogramSeries, createChart,
  type IChartApi, type IPrimitivePaneRenderer, type IPrimitivePaneView, type ISeriesApi, type ISeriesPrimitive,
  type Logical, type SeriesAttachedParameter, type Time,
} from 'lightweight-charts';
import type { Candle } from '@sm/shared';
import { logicalToX, mergeBar, pricePrecision, toCandle, toVolume } from '../chart/bars.ts';
import { timeToIndex, type Drawing } from '../chart/drawings.ts';
import { paintDrawing, type DrawView } from '../chart/drawingLayer.ts';

const UP = '#26a69a';
const DOWN = '#ef5350';

/** A small static chart for a grid card: candles, volume, last-price line and the user's own drawings; the wheel scrolls the page. */
export class MiniChart implements DrawView {
  private readonly chart: IChartApi;
  private readonly candles: ISeriesApi<'Candlestick'>;
  private readonly volume: ISeriesApi<'Histogram'>;
  private lastTime = 0;
  private data: Candle[] = [];
  private tfMs = 60_000;
  drawings: readonly Drawing[] = [];
  private readonly layer: MiniDrawings;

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
    this.layer = new MiniDrawings(this);
    this.candles.attachPrimitive(this.layer);
  }

  /** The user's drawings of this coin (saved from the big chart). */
  setDrawings(drawings: readonly Drawing[]): void {
    this.drawings = drawings;
    this.layer.requestUpdate();
  }

  x(time: number): number | null {
    const idx = timeToIndex(this.data, time, this.tfMs);
    if (idx === null) return null;
    return logicalToX(idx, (w) => this.chart.timeScale().logicalToCoordinate(w as Logical));
  }

  y(price: number): number | null {
    return this.candles.priceToCoordinate(price);
  }

  formatPrice(price: number): string {
    return this.candles.priceFormatter().format(price);
  }

  setData(candles: Candle[], tfMs: number): void {
    this.data = candles;
    this.tfMs = tfMs;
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
    this.data = mergeBar(this.data, bar);
    this.candles.update(toCandle(bar));
    this.volume.update(toVolume(bar));
  }

  destroy(): void {
    this.chart.remove();
  }
}

/** Draws the chart's drawings, read-only and in a smaller font. */
class MiniDrawings implements ISeriesPrimitive<Time> {
  private update: (() => void) | null = null;
  private readonly view: IPrimitivePaneView = {
    zOrder: () => 'top',
    renderer: (): IPrimitivePaneRenderer => ({
      draw: (target) =>
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          for (const d of this.chart.drawings) paintDrawing(context, this.chart, d, mediaSize.width, false, false, 10);
        }),
    }),
  };

  constructor(private readonly chart: MiniChart) {}

  attached(p: SeriesAttachedParameter<Time>): void {
    this.update = p.requestUpdate;
  }

  detached(): void {
    this.update = null;
  }

  requestUpdate(): void {
    this.update?.();
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view];
  }
}
