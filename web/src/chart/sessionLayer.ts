import type {
  IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, Logical, SeriesAttachedParameter, SeriesType, Time,
} from 'lightweight-charts';
import { tfToMs, type Candle, type Timeframe } from '@sm/shared';
import { sessionIntervals, sessionStatus, type SessionInterval } from '../ta/sessions.ts';

type Target = Parameters<IPrimitivePaneRenderer['draw']>[0];

const STORAGE_KEY = 'sm.sessions';
/** Bands are drawn up to this timeframe; on 4h and above a candle is about as long as a session. */
const MAX_TF_MS = 3_600_000;
const STATUS_MS = 15_000;
const FUTURE_MS = 2 * 86_400_000;
const TOOLBAR_PX = 56;

/**
 * «Сессии» button in the top bar: Asia, Europe and America as pale bands behind the candles of the big chart
 * (overlaps blend), and a plate with the sessions open now and the nearest close.
 */
export class SessionLayer {
  private enabled = (() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  })();
  private tf: Timeframe = '15m';
  private first = 0;
  private last = 0;
  private lastIndex = -1;
  intervals: SessionInterval[] = [];
  readonly toggleButton: HTMLButtonElement;
  private readonly plate: HTMLElement;
  private readonly primitive: Primitive;

  constructor(private readonly chart: IChartApi, series: ISeriesApi<SeriesType>, side: HTMLElement) {
    this.primitive = new Primitive(this);
    series.attachPrimitive(this.primitive);
    this.toggleButton = document.createElement('button');
    this.toggleButton.type = 'button';
    this.toggleButton.className = 'sessions-toggle';
    this.toggleButton.textContent = 'Сессии';
    this.toggleButton.title = 'Торговые сессии: Азия, Европа, Америка (подсветка на таймфреймах до 1h)';
    this.toggleButton.addEventListener('click', () => this.setEnabled(!this.enabled));
    this.plate = document.createElement('div');
    this.plate.className = 'ta-panel session-panel';
    side.append(this.plate);
    setInterval(() => this.renderPlate(), STATUS_MS);
    this.sync();
  }

  get visible(): boolean {
    return this.enabled && tfToMs(this.tf) <= MAX_TF_MS && this.lastIndex >= 0;
  }

  /** x of an instant: bars are evenly spaced, so it is extrapolated from the last bar (also into the future). */
  x(t: number): number | null {
    const logical = this.lastIndex + (t - this.last) / tfToMs(this.tf) - 0.5;
    // The chart maps only whole bar indices (a fractional one comes back as 0), so interpolate between two.
    const ts = this.chart.timeScale();
    const i = Math.floor(logical);
    const a = ts.logicalToCoordinate(i as Logical);
    const b = ts.logicalToCoordinate((i + 1) as Logical);
    if (a === null || b === null) return null;
    return a + (b - a) * (logical - i);
  }

  get width(): number {
    return this.chart.timeScale().width();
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

  setTf(tf: Timeframe): void {
    this.tf = tf;
    this.primitive.requestUpdate();
  }

  setCandles(candles: readonly Candle[]): void {
    this.first = candles[0]?.time ?? 0;
    this.last = candles.at(-1)?.time ?? 0;
    this.lastIndex = candles.length - 1;
    this.rebuild();
  }

  onBar(bar: Candle): void {
    if (this.lastIndex < 0 || bar.time <= this.last) return;
    this.last = bar.time;
    this.lastIndex += 1;
    if (!this.intervals.length || (this.intervals.at(-1)?.start ?? 0) < bar.time + FUTURE_MS / 2) this.rebuild();
    else this.primitive.requestUpdate();
  }

  private rebuild(): void {
    this.intervals = this.lastIndex >= 0 ? sessionIntervals(this.first, this.last + FUTURE_MS) : [];
    this.primitive.requestUpdate();
  }

  private sync(): void {
    this.toggleButton.classList.toggle('active', this.enabled);
    this.toggleButton.setAttribute('aria-pressed', String(this.enabled));
    this.plate.hidden = !this.enabled;
    this.renderPlate();
    this.primitive.requestUpdate();
  }

  private renderPlate(): void {
    if (!this.enabled) return;
    const s = sessionStatus(Date.now());
    this.plate.replaceChildren();
    const head = document.createElement('div');
    head.className = 'ta-head';
    head.append('Сейчас: ');
    if (!s.open.length) head.append('сессий нет');
    s.open.forEach((x, i) => {
      if (i) head.append(' + ');
      const name = document.createElement('span');
      name.style.color = x.color;
      name.textContent = x.name;
      head.append(name);
    });
    const line = document.createElement('div');
    line.className = 'session-next';
    line.textContent = s.text;
    this.plate.append(head, line);
  }
}

class Primitive implements ISeriesPrimitive<Time> {
  private update: (() => void) | null = null;
  private readonly view: IPrimitivePaneView = {
    zOrder: () => 'bottom',
    renderer: (): IPrimitivePaneRenderer => ({ draw: (target) => this.draw(target) }),
  };

  constructor(private readonly layer: SessionLayer) {}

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
      const h = mediaSize.height;
      ctx.save();
      ctx.font = "11px system-ui, -apple-system, 'Segoe UI', sans-serif";
      ctx.textBaseline = 'top';
      for (const s of L.intervals) {
        const x1 = L.x(s.start);
        const x2 = L.x(s.end);
        if (x1 === null || x2 === null || x2 < 0 || x1 > w) continue;
        const a = Math.max(0, x1);
        const b = Math.min(w, x2);
        ctx.globalAlpha = 0.09;
        ctx.fillStyle = s.color;
        ctx.fillRect(a, 0, b - a, h);
        // Dashed edge at the start of the session.
        if (x1 >= 0) {
          ctx.globalAlpha = 0.5;
          ctx.strokeStyle = s.color;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(Math.round(x1) + 0.5, 0);
          ctx.lineTo(Math.round(x1) + 0.5, h);
          ctx.stroke();
        }
        // Name at the start, or at the left edge when the session began off screen.
        // (the drawing toolbar covers the first ~55 px, so a label never sits under it)
        const lx = Math.max(a + 4, TOOLBAR_PX);
        if (b - lx > 40) {
          ctx.globalAlpha = 0.9;
          const row = s.name === 'Азия' ? 0 : s.name === 'Европа' ? 1 : 2;
          ctx.fillText(s.name, lx, 6 + row * 14);
        }
      }
      ctx.restore();
    });
  }
}
