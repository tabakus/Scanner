import type {
  IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, Logical,
  SeriesAttachedParameter, SeriesType, Time,
} from 'lightweight-charts';
import { tfToMs, type Candle, type Timeframe } from '@sm/shared';
import { logicalToX, mergeBar } from './bars.ts';
import { computeNexus2, DEFAULTS2, type Nexus2Result } from '../cap/nexus2.ts';
import { hline, segment, tag, text } from './overlayPaint.ts';

type Target = Parameters<IPrimitivePaneRenderer['draw']>[0];

const STORAGE_KEY = 'sm.nexus2';
const GREEN = '#26a69a';
const RED = '#ef5350';
const MAROON = '#b03a3a';
const AQUA = '#4dd0e1';
const LIME = '#7cd17c';
const PURPLE = '#b388ff';

/** NEXUS v2: grid signals, capitulation limits and the five-wave long, switched by the NX2 button. Needs only the chart's candles. */
export class Nexus2Layer {
  private enabled = (() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  })();
  private tf: Timeframe = '1h';
  private candles: Candle[] = [];
  result: Nexus2Result | null = null;
  private readonly primitive: Primitive;
  readonly toggleButton: HTMLButtonElement;

  constructor(private readonly chart: IChartApi, private readonly series: ISeriesApi<SeriesType>) {
    this.primitive = new Primitive(this);
    series.attachPrimitive(this.primitive);
    this.toggleButton = document.createElement('button');
    this.toggleButton.type = 'button';
    this.toggleButton.textContent = 'NX2';
    this.toggleButton.title = 'NEXUS v2: сетка памп/дамп, капитуляция, волны (лучше на 1h)';
    this.toggleButton.addEventListener('click', () => this.setEnabled(!this.enabled));
    this.markButton();
  }

  get visible(): boolean {
    return this.enabled && this.result !== null;
  }

  get closed(): readonly Candle[] {
    return this.candles;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    try {
      localStorage.setItem(STORAGE_KEY, on ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
    this.recompute();
  }

  setChart(_symbol: string, tf: Timeframe): void {
    this.tf = tf;
  }

  setCandles(candles: Candle[]): void {
    this.candles = candles.filter((c) => c.closed);
    this.recompute();
  }

  onBar(bar: Candle): void {
    if (!bar.closed || this.candles.at(-1)?.time === bar.time) return;
    this.candles = mergeBar(this.candles, bar);
    this.recompute();
  }

  x(index: number): number | null {
    return logicalToX(index, (w) => this.chart.timeScale().logicalToCoordinate(w as Logical));
  }

  y(price: number): number | null {
    return this.series.priceToCoordinate(price);
  }

  private recompute(): void {
    this.result = this.enabled && this.candles.length ? computeNexus2(this.candles, tfToMs(this.tf), DEFAULTS2) : null;
    this.markButton();
    this.primitive.requestUpdate();
  }

  private markButton(): void {
    this.toggleButton.classList.toggle('active', this.enabled);
    this.toggleButton.setAttribute('aria-pressed', String(this.enabled));
  }
}

class Primitive implements ISeriesPrimitive<Time> {
  private update: (() => void) | null = null;
  private readonly view: IPrimitivePaneView = {
    zOrder: () => 'top',
    renderer: (): IPrimitivePaneRenderer => ({ draw: (target) => this.draw(target) }),
  };

  constructor(private readonly layer: Nexus2Layer) {}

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
    const r = L.result;
    if (!L.visible || !r) return;
    const P = DEFAULTS2;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      ctx.font = "11px system-ui, -apple-system, 'Segoe UI', sans-serif";
      // 1) Grids: entry, adds, grid stop, trailing activation.
      for (const g of r.grids) {
        const col = g.short ? RED : GREEN;
        hline(ctx, L, g.index, g.to, g.price, col, [], 2);
        for (const a of g.adds) hline(ctx, L, g.index, g.to, a, g.short ? 'rgba(239,83,80,0.5)' : 'rgba(38,166,154,0.5)', [1, 3], 1);
        hline(ctx, L, g.index, g.to, g.stop, MAROON, [6, 4], 1);
        hline(ctx, L, g.index, g.to, g.trail, AQUA, [6, 4], 1);
        const x = L.x(g.index);
        const y = L.y(g.price);
        if (x !== null && y !== null) {
          tag(ctx, x, y, [g.short ? 'ШОРТ сетка' : 'ЛОНГ сетка', `${g.short ? 'памп' : 'дамп'} ${g.move.toFixed(1)}%`], col, '#ffffff', !g.short);
        }
      }
      // 2) Capitulation.
      for (const lim of r.limits) {
        const s = hline(ctx, L, lim.from, lim.to, lim.price, 'rgba(124,209,124,0.75)', [6, 4], 2);
        if (s) {
          ctx.fillStyle = LIME;
          ctx.textBaseline = 'middle';
          ctx.fillText(`лимитка капитуляции −${P.capPct}%`, s.xb + 4, s.y);
        }
      }
      for (const e of r.entries) {
        hline(ctx, L, e.index, e.to, e.tp, GREEN, [6, 4], 1);
        hline(ctx, L, e.index, e.to, e.sl, MAROON, [6, 4], 1);
        const x = L.x(e.index);
        const y = L.y(e.price);
        if (x !== null && y !== null) tag(ctx, x, y, ['КАПИТУЛЯЦИЯ лонг', `цель +${P.capTP}% / стоп −${P.capSL}%`], LIME, '#0b0e11', true);
      }
      // 3) Waves: the count, C, the B line, stop and target.
      const names = ['0', '1', '2', '3', '4', '5', '(1)', 'A', 'B'];
      for (const w of r.waves) {
        w.pivots.forEach((p, k) => {
          const next = w.pivots[k + 1];
          if (next) segment(ctx, L, p, next, k < 5 ? 'rgba(179,136,255,0.45)' : 'rgba(179,136,255,0.85)', [], k < 5 ? 1 : 2);
          const x = L.x(p.index);
          const y = L.y(p.price);
          if (x !== null && y !== null) text(ctx, x, y, names[k]!, PURPLE, k % 2 === 1);
        });
        segment(ctx, L, w.pivots[8]!, w.c, PURPLE, [], 2);
        const cx = L.x(w.c.index);
        const cy = L.y(w.c.price);
        if (cx !== null && cy !== null) text(ctx, cx, cy, 'C', PURPLE, true);
        hline(ctx, L, w.b.from, w.index, w.b.price, 'rgba(179,136,255,0.6)', [1, 3], 1);
        hline(ctx, L, w.index, w.to, w.stop, MAROON, [6, 4], 1);
        hline(ctx, L, w.index, w.to, w.target, GREEN, [6, 4], 1);
        const x = L.x(w.index);
        const y = L.y(L.closed[w.index]?.low ?? w.stop);
        if (x !== null && y !== null) tag(ctx, x, y, ['ВОЛНЫ лонг (пробой B)', `откат ${w.retr.toFixed(2)} | цель ${P.wRR}R`], '#7e57c2', '#ffffff', true);
      }
      ctx.restore();
    });
  }
}
