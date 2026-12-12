import type { IChartApi, ISeriesApi, SeriesType } from 'lightweight-charts';
import { tfToMs, type Candle, type Timeframe } from '@sm/shared';
import { candleLeft, fmtLeftSec } from '../ui/candleTimer.ts';

/** Time left in the current candle, shown on the price scale just under the last price. */
export class CandleTimer {
  private readonly el: HTMLDivElement;
  private tfMs = tfToMs('15m');
  private last: Candle | null = null;
  private frame = 0;
  private text = '';
  private top = '';

  constructor(private readonly chart: IChartApi, private readonly series: ISeriesApi<SeriesType>, host: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'candle-timer';
    this.el.title = 'До закрытия свечи';
    this.el.hidden = true;
    host.append(this.el);
    // The label follows the price on every frame (scrolling and zooming move it); the text changes every second.
    const loop = () => {
      this.place();
      this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
  }

  setTf(tf: Timeframe): void {
    // The candles of the new chart arrive before its timeframe is set, so the last candle is kept.
    this.tfMs = tfToMs(tf);
  }

  setCandles(candles: readonly Candle[]): void {
    this.last = candles.at(-1) ?? null;
  }

  onBar(bar: Candle): void {
    if (!this.last || bar.time >= this.last.time) this.last = bar;
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.el.remove();
  }

  private place(): void {
    const y = this.last ? this.series.priceToCoordinate(this.last.close) : null;
    const width = this.chart.priceScale('right').width();
    if (y === null || !this.last || !width) {
      this.el.hidden = true;
      return;
    }
    const text = fmtLeftSec(candleLeft(this.last.time, this.tfMs, Date.now()));
    if (text !== this.text) this.el.textContent = this.text = text;
    // Just under the price label, inside the price scale.
    const top = `${Math.round(y + 10)}px`;
    if (top !== this.top) this.el.style.top = this.top = top;
    this.el.style.width = `${width}px`;
    this.el.hidden = false;
  }
}
