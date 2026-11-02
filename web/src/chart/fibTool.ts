import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { Candle, Timeframe } from '@sm/shared';

export interface FibPoint {
  time: number;
  price: number;
}

export interface ManualFib {
  a: FibPoint;
  b: FibPoint;
}

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const key = (symbol: string, tf: Timeframe) => `sm.fib.${symbol}:${tf}`;

/** Snaps a price to the candle's high or low when within `tol`, like a magnet. */
export function snapPrice(candle: Pick<Candle, 'high' | 'low'> | undefined, price: number, tol: number): number {
  if (!candle) return price;
  if (Math.abs(price - candle.high) <= tol) return candle.high;
  if (Math.abs(price - candle.low) <= tol) return candle.low;
  return price;
}

export function loadManualFib(symbol: string, tf: Timeframe, storage: KeyValueStorage = localStorage): ManualFib | null {
  try {
    const v = JSON.parse(storage.getItem(key(symbol, tf)) ?? 'null');
    return v && typeof v.a?.price === 'number' && typeof v.b?.price === 'number' ? v : null;
  } catch {
    return null;
  }
}

export function saveManualFib(symbol: string, tf: Timeframe, fib: ManualFib | null, storage: KeyValueStorage = localStorage): void {
  try {
    if (fib) storage.setItem(key(symbol, tf), JSON.stringify(fib));
    else storage.removeItem(key(symbol, tf));
  } catch {
    /* storage unavailable */
  }
}

/** Snap radius in pixels for sticking a point to a candle's high/low. */
const SNAP_PX = 8;

export interface FibToolHost {
  chart: IChartApi;
  candles: ISeriesApi<'Candlestick'>;
  el: HTMLElement;
  /** Candle at a logical bar index, if any. */
  candleAt(index: number): Candle | undefined;
}

/**
 * Drag-to-draw Fibonacci: press at the impulse start, drag to its end, release. While armed the chart
 * does not scroll. `onDraw` gets the preview while dragging and the final grid on release.
 */
export class FibTool {
  private armed = false;
  private start: FibPoint | null = null;

  constructor(
    private readonly host: FibToolHost,
    private readonly onDraw: (fib: ManualFib, final: boolean) => void,
    private readonly onArmedChange: (armed: boolean) => void,
  ) {
    host.el.addEventListener('mousedown', (e) => this.down(e));
    window.addEventListener('mousemove', (e) => this.move(e));
    window.addEventListener('mouseup', (e) => this.up(e));
    window.addEventListener('keydown', (e) => e.key === 'Escape' && this.setArmed(false));
  }

  get isArmed(): boolean {
    return this.armed;
  }

  setArmed(armed: boolean): void {
    this.armed = armed;
    this.start = null;
    this.host.chart.applyOptions({ handleScroll: !armed, handleScale: !armed });
    this.host.el.style.cursor = armed ? 'crosshair' : '';
    this.onArmedChange(armed);
  }

  private point(e: MouseEvent): FibPoint | null {
    const rect = this.host.el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const logical = this.host.chart.timeScale().coordinateToLogical(x);
    const raw = this.host.candles.coordinateToPrice(y);
    if (logical === null || raw === null) return null;
    const candle = this.host.candleAt(Math.round(logical as number));
    if (!candle) return null;
    const below = this.host.candles.coordinateToPrice(y + SNAP_PX);
    const tol = below === null ? 0 : Math.abs(raw - below);
    return { time: candle.time, price: snapPrice(candle, raw, tol) };
  }

  private down(e: MouseEvent): void {
    if (!this.armed || e.button !== 0) return;
    this.start = this.point(e);
    e.preventDefault();
  }

  private move(e: MouseEvent): void {
    if (!this.armed || !this.start) return;
    const b = this.point(e);
    if (b) this.onDraw({ a: this.start, b }, false);
  }

  private up(e: MouseEvent): void {
    if (!this.armed || !this.start) return;
    const b = this.point(e);
    const a = this.start;
    this.setArmed(false);
    if (b && (b.time !== a.time || b.price !== a.price)) this.onDraw({ a, b }, true);
  }
}

