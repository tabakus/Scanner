import type {
  IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time,
} from 'lightweight-charts';
import { fetchLiqBars, type LiqBarRow } from '../api.ts';
import { LiqMap, type Cluster } from '../ta/liqmap.ts';

type Target = Parameters<IPrimitivePaneRenderer['draw']>[0];

const STORAGE_KEY = 'sm.liq';
/** The map is rebuilt this often while switched on (the server fetches only the new 5m bars). */
const REFRESH_MS = 60_000;
/** Band width and how far from the price bands are kept. */
const BAND = 0.0025;
const SPAN = 0.3;
const HIST_PX = 110;
const SHORTS = '#ef5350';
const LONGS = '#26a69a';

export interface LiqBand extends Cluster {
  side: 'shorts' | 'longs';
  lo: number;
  hi: number;
}

/** Builds the map from the 5m history; bands around the last close, heaviest first on each side. */
export function liqBands(rows: readonly LiqBarRow[]): LiqBand[] {
  const last = rows.at(-1);
  if (!last) return [];
  const m = new LiqMap();
  for (const [, open, high, low, close, oi] of rows) m.step({ open, high, low, close }, oi);
  const c = m.clusters(last[4], SPAN, BAND);
  const half = Math.log(1 + BAND) / 2;
  const band = (x: Cluster, side: LiqBand['side']): LiqBand => ({ ...x, side, lo: x.price * Math.exp(-half), hi: x.price * Math.exp(half) });
  return [...c.above.map((x) => band(x, 'shorts')), ...c.below.map((x) => band(x, 'longs'))];
}

export function money(usd: number): string {
  if (usd >= 1e9) return `$${(usd / 1e9).toFixed(1)} млрд`;
  if (usd >= 1e6) return `$${(usd / 1e6).toFixed(1)} млн`;
  return `$${Math.round(usd / 1e3)} тыс`;
}

/**
 * «ЛИКВ» button: our own estimate of where liquidations wait (from open interest, like public heatmaps),
 * drawn behind the candles. A background hint, not a direction: on 2023–2026 history the price leaned toward the
 * heavier side by only +0.06% a day, less than a trade's fees.
 */
export class LiqLayer {
  private enabled = (() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  })();
  private symbol = '';
  private seq = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  bands: LiqBand[] = [];
  readonly toggleButton: HTMLButtonElement;
  private readonly primitive: Primitive;

  constructor(private readonly chart: IChartApi, private readonly series: ISeriesApi<SeriesType>) {
    this.primitive = new Primitive(this);
    series.attachPrimitive(this.primitive);
    this.toggleButton = document.createElement('button');
    this.toggleButton.type = 'button';
    this.toggleButton.textContent = 'ЛИКВ';
    this.toggleButton.title =
      'Карта ликвидаций (своя оценка по открытому интересу за 30 дней): выше цены — ликвидации шортов, ниже — лонгов. Фон-подсказка, не прогноз.';
    this.toggleButton.addEventListener('click', () => this.setEnabled(!this.enabled));
    this.sync();
  }

  get visible(): boolean {
    return this.enabled && this.bands.length > 0;
  }

  get width(): number {
    return this.chart.timeScale().width();
  }

  y(price: number): number | null {
    return this.series.priceToCoordinate(price);
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    try {
      localStorage.setItem(STORAGE_KEY, on ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
    this.sync();
  }

  setChart(symbol: string): void {
    if (symbol === this.symbol) return;
    this.symbol = symbol;
    this.bands = [];
    this.sync();
  }

  private sync(): void {
    this.toggleButton.classList.toggle('active', this.enabled);
    this.toggleButton.setAttribute('aria-pressed', String(this.enabled));
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.enabled && this.symbol) {
      void this.load();
      this.timer = setInterval(() => void this.load(), REFRESH_MS);
    }
    this.primitive.requestUpdate();
  }

  private async load(): Promise<void> {
    const seq = ++this.seq;
    const rows = await fetchLiqBars(this.symbol);
    if (seq !== this.seq || !this.enabled) return;
    this.bands = rows ? liqBands(rows) : [];
    this.primitive.requestUpdate();
  }
}

class Primitive implements ISeriesPrimitive<Time> {
  private update: (() => void) | null = null;
  private readonly view: IPrimitivePaneView = {
    zOrder: () => 'bottom',
    renderer: (): IPrimitivePaneRenderer => ({ draw: (target) => this.draw(target) }),
  };

  constructor(private readonly layer: LiqLayer) {}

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

  private draw(target: Target): void {
    const L = this.layer;
    if (!L.visible) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const w = Math.min(L.width, mediaSize.width);
      const max = Math.max(...L.bands.map((b) => b.qty));
      if (!(max > 0)) return;
      ctx.save();
      for (const b of L.bands) {
        const r = b.qty / max;
        if (r < 0.05) continue;
        const y1 = L.y(b.hi);
        const y2 = L.y(b.lo);
        if (y1 === null || y2 === null) continue;
        const top = Math.min(y1, y2);
        const h = Math.max(1, Math.abs(y2 - y1));
        // Background: the heavier the band, the brighter.
        ctx.globalAlpha = 0.03 + 0.2 * r;
        ctx.fillStyle = '#f0b90b';
        ctx.fillRect(0, top, w, h);
        // Profile at the right edge: shorts above in red, longs below in green.
        ctx.globalAlpha = 0.25 + 0.5 * r;
        ctx.fillStyle = b.side === 'shorts' ? SHORTS : LONGS;
        ctx.fillRect(w - HIST_PX * r, top, HIST_PX * r, h);
      }
      // Labels for the two heaviest bands on each side.
      ctx.globalAlpha = 1;
      ctx.font = "11px system-ui, -apple-system, 'Segoe UI', sans-serif";
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const side of ['shorts', 'longs'] as const) {
        for (const b of L.bands.filter((x) => x.side === side).slice(0, 2)) {
          const y = L.y(b.price);
          if (y === null) continue;
          ctx.fillStyle = side === 'shorts' ? SHORTS : LONGS;
          const what = side === 'shorts' ? 'шортов' : 'лонгов';
          ctx.fillText(`ликв. ${what} ≈ ${money(b.qty * b.price)}`, w - HIST_PX * (b.qty / max) - 6, y);
        }
      }
      ctx.restore();
    });
  }
}
