import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
} from 'lightweight-charts';
import type { Candle, Markup } from '@sm/shared';
import { toChartTime } from './bars.ts';
import { hitTest, manualFibDrawables, markupToDrawables, type Drawable, type LayerId } from './drawables.ts';
import type { ManualFib } from './fibTool.ts';
import { Overlay } from './overlay.ts';

const UP = '#26a69a';
const DOWN = '#ef5350';

/** Candles, a volume histogram in the bottom 20%, markup layers and a hover tooltip. */
export class ChartView {
  readonly chart: IChartApi;
  readonly candles: ISeriesApi<'Candlestick'>;
  private readonly volume: ISeriesApi<'Histogram'>;
  private readonly overlay: Overlay;
  private readonly tooltip: HTMLElement;
  private times: number[] = [];
  private bars: Candle[] = [];
  private tfMs = 60_000;
  private manualFib: ManualFib | null = null;
  private markup?: Markup;
  private htfMarkup?: Markup;
  private layers: ReadonlySet<LayerId> = new Set();
  private drawables: Drawable[] = [];

  constructor(readonly el: HTMLElement) {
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
    this.overlay = new Overlay(this.candles);

    this.tooltip = document.createElement('div');
    this.tooltip.className = 'chart-tooltip';
    el.append(this.tooltip);
    this.chart.subscribeCrosshairMove((p) => this.onHover(p.point, p.logical));
  }

  setData(candles: Candle[]): void {
    this.bars = [...candles];
    this.times = candles.map((c) => c.time);
    this.tfMs = candles.length > 1 ? candles[1].time - candles[0].time : 60_000;
    this.overlay.setTimes(this.times, this.tfMs);
    this.candles.setData(candles.map(toCandle));
    this.volume.setData(candles.map(toVolume));
    this.chart.timeScale().scrollToRealTime();
  }

  update(bar: Candle): void {
    const last = this.bars[this.bars.length - 1];
    if (!last || bar.time > last.time) {
      this.bars.push(bar);
      this.times.push(bar.time);
    } else if (bar.time === last.time) {
      this.bars[this.bars.length - 1] = bar;
    }
    this.candles.update(toCandle(bar));
    this.volume.update(toVolume(bar));
  }

  /** Candle at a logical bar index (for the Fibonacci tool's snapping). */
  candleAt(index: number): Candle | undefined {
    return this.bars[index];
  }

  /** The hand-drawn Fibonacci grid, or null to clear it. */
  setManualFib(fib: ManualFib | null): void {
    this.manualFib = fib;
    this.redraw();
  }

  setMarkup(markup: Markup | undefined, htfMarkup: Markup | undefined): void {
    this.markup = markup;
    this.htfMarkup = htfMarkup;
    this.redraw();
  }

  setLayers(layers: ReadonlySet<LayerId>): void {
    this.layers = layers;
    this.redraw();
  }

  private redraw(): void {
    const last = this.bars[this.bars.length - 1];
    const ctx = { price: last?.close ?? 0, lastTime: last?.time ?? 0, tfMs: this.tfMs };
    this.drawables = [
      ...(this.markup ? markupToDrawables(this.markup, this.htfMarkup, this.layers, ctx) : []),
      ...(this.manualFib ? manualFibDrawables(this.manualFib.a, this.manualFib.b) : []),
    ];
    this.overlay.render(this.drawables);
  }

  private onHover(point: { x: number; y: number } | undefined, logical: number | undefined): void {
    const hide = () => {
      this.tooltip.style.display = 'none';
    };
    if (!point || logical === undefined || this.times.length < 2) return hide();
    const price = this.candles.coordinateToPrice(point.y);
    const below = this.candles.coordinateToPrice(point.y + 1);
    if (price === null || below === null) return hide();
    const i = Math.max(0, Math.min(Math.round(logical), this.times.length - 1));
    const tfMs = this.times[1] - this.times[0];
    const time = this.times[i] + (Math.round(logical) - i) * tfMs;
    const hit = hitTest(this.drawables, time, price, Math.abs(price - below));
    if (!hit) return hide();
    this.tooltip.textContent = hit.tooltip;
    this.tooltip.style.display = 'block';
    this.tooltip.style.left = `${Math.min(point.x + 12, this.el.clientWidth - 220)}px`;
    this.tooltip.style.top = `${point.y + 12}px`;
  }
}

const toCandle = (c: Candle) => ({ time: toChartTime(c.time), open: c.open, high: c.high, low: c.low, close: c.close });
const toVolume = (c: Candle) => ({
  time: toChartTime(c.time),
  value: c.volume,
  color: c.close >= c.open ? 'rgba(38,166,154,0.5)' : 'rgba(239,83,80,0.5)',
});
