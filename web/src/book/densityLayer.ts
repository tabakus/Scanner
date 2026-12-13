import type {
  IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time,
} from 'lightweight-charts';
import { densities, formatUsd, type BookSides } from './ladder.ts';

type Target = Parameters<IPrimitivePaneRenderer['draw']>[0];

/** One chart row is this many pixels: levels closer than that add up. */
const ROW_PX = 3;
const PER_SIDE = 6;
const BAR_PX = 90;
const ASK = '#ef5350';
const BID = '#26a69a';
const FONT = "10px system-ui, -apple-system, 'Segoe UI', sans-serif";

/**
 * Densities of the live Binance book on the big chart, right by the price scale: a bar per big level (red asks,
 * green bids, longer = more dollars) with its size. Shown while the «Стакан» panel is on, redrawn on every update.
 */
export class DensityLayer {
  private book: BookSides | null = null;
  private tick = 0;
  private readonly primitive: Primitive;

  constructor(private readonly chart: IChartApi, private readonly series: ISeriesApi<SeriesType>) {
    this.primitive = new Primitive(this);
    series.attachPrimitive(this.primitive);
  }

  /** The book to mark; null hides the layer. */
  set(data: { book: BookSides; tick: number } | null): void {
    this.book = data?.book ?? null;
    this.tick = data?.tick ?? 0;
    this.primitive.requestUpdate();
  }

  draw(target: Target): void {
    const book = this.book;
    if (!book) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const top = this.series.coordinateToPrice(0);
      const below = this.series.coordinateToPrice(ROW_PX);
      if (top === null || below === null) return;
      const bucket = Math.max(this.tick, Math.abs(top - below));
      const list = densities(book, bucket, PER_SIDE);
      if (!list.length) return;
      const w = Math.min(this.chart.timeScale().width(), mediaSize.width);
      const max = Math.max(...list.map((d) => d.usd));
      const h = Math.max(2, ROW_PX);
      ctx.save();
      ctx.font = FONT;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const d of list) {
        // An ask bucket spans (price - bucket, price], a bid bucket [price, price + bucket): mark its middle.
        const y = this.series.priceToCoordinate(d.side === 'ask' ? d.price - bucket / 2 : d.price + bucket / 2);
        if (y === null || y < 0 || y > mediaSize.height) continue;
        const color = d.side === 'ask' ? ASK : BID;
        const len = Math.max(6, (BAR_PX * d.usd) / max);
        // A faint line across the chart, the bar at the price scale and its size left of the bar.
        ctx.globalAlpha = 0.18;
        ctx.fillStyle = color;
        ctx.fillRect(0, Math.round(y), w, 1);
        ctx.globalAlpha = 0.75;
        ctx.fillRect(w - len, Math.round(y - h / 2), len, h);
        ctx.globalAlpha = 1;
        const label = formatUsd(d.usd);
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(11,14,17,0.8)';
        ctx.fillRect(w - len - tw - 8, y - 7, tw + 6, 14);
        ctx.fillStyle = color;
        ctx.fillText(label, w - len - 5, y);
      }
      ctx.restore();
    });
  }
}

class Primitive implements ISeriesPrimitive<Time> {
  private update: (() => void) | null = null;
  private readonly view: IPrimitivePaneView = {
    zOrder: () => 'top',
    renderer: (): IPrimitivePaneRenderer => ({ draw: (target) => this.layer.draw(target) }),
  };

  constructor(private readonly layer: DensityLayer) {}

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
