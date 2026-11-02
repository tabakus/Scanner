import {
  createSeriesMarkers,
  type IChartApi,
  type IPrimitivePaneRenderer,
  type IPrimitivePaneView,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type ISeriesPrimitive,
  type Logical,
  type SeriesAttachedParameter,
  type Time,
} from 'lightweight-charts';
import { toChartTime } from './bars.ts';
import type { Drawable } from './drawables.ts';

type Shape = Exclude<Drawable, { kind: 'marker' }>;
type CanvasRenderingTarget2D = Parameters<IPrimitivePaneRenderer['draw']>[0];

/**
 * Draws rects and segments in one series primitive and markers via the markers plugin.
 * Times map to x through the candle times, so shapes may start before the first bar or end after the last.
 */
export class Overlay {
  private readonly primitive = new ShapesPrimitive();
  private readonly markers: ISeriesMarkersPluginApi<Time>;

  constructor(series: ISeriesApi<'Candlestick'>) {
    series.attachPrimitive(this.primitive);
    this.markers = createSeriesMarkers(series, []);
  }

  /** Candle times (ms) of the current data and bar duration, used to place shapes in time. */
  setTimes(times: number[], tfMs: number): void {
    this.primitive.times = times;
    this.primitive.tfMs = tfMs;
  }

  render(drawables: readonly Drawable[]): void {
    this.primitive.shapes = drawables.filter((d): d is Shape => d.kind !== 'marker');
    this.primitive.requestUpdate();
    const markers = drawables
      .filter((d): d is Extract<Drawable, { kind: 'marker' }> => d.kind === 'marker')
      .sort((a, b) => a.time - b.time)
      .map((m) => ({
        time: toChartTime(m.time),
        position: m.position === 'above' ? ('aboveBar' as const) : ('belowBar' as const),
        shape: m.text === '$' ? ('circle' as const) : m.position === 'above' ? ('arrowDown' as const) : ('arrowUp' as const),
        color: m.color,
        text: m.text,
        size: 0.6,
      }));
    this.markers.setMarkers(markers);
  }
}

class ShapesPrimitive implements ISeriesPrimitive<Time> {
  shapes: Shape[] = [];
  times: number[] = [];
  tfMs = 60_000;
  private chart: IChartApi | null = null;
  private series: ISeriesApi<'Candlestick'> | null = null;
  private update: (() => void) | null = null;
  private readonly view: IPrimitivePaneView = {
    zOrder: () => 'bottom',
    renderer: (): IPrimitivePaneRenderer => ({ draw: (target) => this.draw(target) }),
  };

  attached(p: SeriesAttachedParameter<Time>): void {
    this.chart = p.chart;
    this.series = p.series as ISeriesApi<'Candlestick'>;
    this.update = p.requestUpdate;
  }

  detached(): void {
    this.chart = this.series = this.update = null;
  }

  requestUpdate(): void {
    this.update?.();
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view];
  }

  /** x in media pixels for a time in ms, via fractional logical index. */
  private x(time: number): number | null {
    const ts = this.times;
    if (!this.chart || ts.length === 0) return null;
    let lo = 0;
    let hi = ts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ts[mid] < time) lo = mid + 1;
      else hi = mid;
    }
    const logical = lo < ts.length
      ? lo - (ts[lo] - time) / this.tfMs
      : ts.length - 1 + (time - ts[ts.length - 1]) / this.tfMs;
    return this.chart.timeScale().logicalToCoordinate(logical as Logical);
  }

  private draw(target: CanvasRenderingTarget2D): void {
    const series = this.series;
    if (!series) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.font = '10px system-ui, sans-serif';
      ctx.textBaseline = 'bottom';
      for (const s of this.shapes) {
        if (s.kind === 'line') {
          this.line(ctx, series, s);
          continue;
        }
        const x1 = this.x(s.t1) ?? 0;
        const x2 = s.t2 === null ? mediaSize.width : (this.x(s.t2) ?? mediaSize.width);
        if (x2 < 0 || x1 > mediaSize.width) continue;
        if (s.kind === 'rect') {
          const yTop = series.priceToCoordinate(s.top);
          const yBottom = series.priceToCoordinate(s.bottom);
          if (yTop === null || yBottom === null) continue;
          ctx.fillStyle = s.color;
          ctx.fillRect(x1, yTop, Math.max(x2 - x1, 1), Math.max(yBottom - yTop, 1));
          if (s.label) this.label(ctx, s.label, x1 + 2, yTop - 1, s.color, 'left');
        } else {
          const y = series.priceToCoordinate(s.price);
          if (y === null) continue;
          ctx.strokeStyle = s.color;
          ctx.lineWidth = s.width ?? 1;
          ctx.setLineDash(s.dash ? [4, 3] : []);
          ctx.beginPath();
          ctx.moveTo(x1, Math.round(y) + 0.5);
          ctx.lineTo(x2, Math.round(y) + 0.5);
          ctx.stroke();
          if (s.label) {
            const right = s.t2 === null;
            this.label(ctx, s.label, right ? Math.min(x2, mediaSize.width) - 4 : (x1 + x2) / 2, y - 2, s.color, right ? 'right' : 'center');
          }
        }
      }
      ctx.setLineDash([]);
    });
  }

  private line(ctx: CanvasRenderingContext2D, series: ISeriesApi<'Candlestick'>, s: Extract<Shape, { kind: 'line' }>): void {
    const x1 = this.x(s.t1);
    const x2 = this.x(s.t2);
    const y1 = series.priceToCoordinate(s.p1);
    const y2 = series.priceToCoordinate(s.p2);
    if (x1 === null || x2 === null || y1 === null || y2 === null) return;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1;
    ctx.setLineDash(s.dash ? [3, 3] : []);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  private label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign): void {
    ctx.textAlign = align;
    ctx.fillStyle = color.replace(/,[\d.]+\)$/, ',0.95)');
    ctx.fillText(text, x, y);
  }
}
