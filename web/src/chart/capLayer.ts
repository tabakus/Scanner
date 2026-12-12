import type {
  IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, Logical,
  SeriesAttachedParameter, SeriesType, Time,
} from 'lightweight-charts';
import { tfToMs, type Candle, type Timeframe } from '@sm/shared';
import { fetchCandles, fetchDerivatives } from '../api.ts';
import { logicalToX, mergeBar } from './bars.ts';
import { MarketBackground, MARKET_HISTORY } from '../cap/market.ts';
import { breadthAt, computeNexus, DEFAULTS, type Breadth, type NexusResult } from '../cap/nexus.ts';
import { hline, tag } from './overlayPaint.ts';

type Target = Parameters<IPrimitivePaneRenderer['draw']>[0];

const STORAGE_KEY = 'sm.nexus';
const LIME = '#7cd17c';
const GREY = '#848e9c';
const TEAL = '#26a69a';
const RED = '#ef5350';
const AQUA = '#4dd0e1';
/** Funding below this before the entry is a warning sign (from the original's note). */
const FUNDING_FLOOR = -0.0003;

const market = new MarketBackground((s) => fetchCandles(s, '1h', MARKET_HISTORY));

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** NEXUS "Капитуляция": the user's capitulation longs on the chart, switched by its button. */
export class CapLayer {
  private enabled = (() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  })();
  private symbol = '';
  private tf: Timeframe = '1h';
  private candles: Candle[] = [];
  private byHour: Map<number, { b10: number | null; b20: number | null; n: number }> | null = null;
  private funding: number | null = null;
  private loading = false;
  private failed = false;
  private seq = 0;
  result: NexusResult | null = null;
  private readonly primitive: CapPrimitive;
  private readonly panel: HTMLDivElement;
  readonly toggleButton: HTMLButtonElement;

  constructor(private readonly chart: IChartApi, private readonly series: ISeriesApi<SeriesType>, host: HTMLElement) {
    this.primitive = new CapPrimitive(this);
    series.attachPrimitive(this.primitive);
    this.toggleButton = el('button', 'cap-toggle', 'КАП');
    this.toggleButton.type = 'button';
    this.toggleButton.title = 'NEXUS Капитуляция: уверенные лонги после дампа при панике рынка (лучше на 1h)';
    this.toggleButton.addEventListener('click', () => this.setEnabled(!this.enabled));
    this.panel = el('div', 'ta-panel cap-panel');
    this.panel.setAttribute('role', 'status');
    this.panel.setAttribute('aria-label', 'NEXUS Капитуляция');
    host.append(this.panel);
    this.render();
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
    if (on) void this.refresh();
    else this.render();
  }

  setChart(symbol: string, tf: Timeframe): void {
    if (symbol === this.symbol && tf === this.tf) return;
    this.symbol = symbol;
    this.tf = tf;
    this.funding = null;
    this.result = null;
    if (this.enabled) void this.refresh();
    else this.render();
  }

  setCandles(candles: Candle[]): void {
    this.candles = candles.filter((c) => c.closed);
    this.recompute();
  }

  onBar(bar: Candle): void {
    if (!bar.closed) return;
    const before = this.candles.at(-1);
    if (before?.time === bar.time) return;
    this.candles = mergeBar(this.candles, bar);
    void this.refresh();
  }

  x(index: number): number | null {
    return logicalToX(index, (w) => this.chart.timeScale().logicalToCoordinate(w as Logical));
  }

  y(price: number): number | null {
    return this.series.priceToCoordinate(price);
  }

  barWidth(): number {
    const a = this.x(0);
    const b = this.x(1);
    return a !== null && b !== null ? Math.max(1, b - a) : 6;
  }

  /** Loads the market background (cached for every chart) and the coin's funding, then recomputes. */
  private async refresh(): Promise<void> {
    if (!this.enabled || !this.symbol) return this.render();
    const seq = ++this.seq;
    this.loading = !this.byHour;
    this.render();
    try {
      const [byHour, d] = await Promise.all([market.get(), fetchDerivatives(this.symbol)]);
      if (seq !== this.seq) return;
      this.byHour = byHour;
      this.funding = d?.funding ?? null;
      this.failed = false;
    } catch {
      if (seq !== this.seq) return;
      this.failed = !this.byHour;
    }
    this.loading = false;
    this.recompute();
  }

  private recompute(): void {
    if (this.enabled && this.byHour && this.candles.length) {
      const byHour = this.byHour;
      const tfMs = tfToMs(this.tf);
      this.result = computeNexus(this.candles, tfMs, (t) => breadthAt(byHour, t, tfMs), DEFAULTS);
    }
    this.render();
  }

  private render(): void {
    this.toggleButton.classList.toggle('active', this.enabled);
    this.toggleButton.setAttribute('aria-pressed', String(this.enabled));
    this.panel.hidden = !this.enabled;
    this.panel.replaceChildren();
    if (this.enabled) this.fillPanel();
    this.primitive.requestUpdate();
  }

  private fillPanel(): void {
    const p = this.panel;
    p.append(el('div', 'ta-head flat', 'NEXUS Капитуляция'));
    if (this.failed) return void p.append(el('div', 'ta-muted', 'не удалось загрузить фон рынка'));
    if (this.loading || !this.result) return void p.append(el('div', 'ta-muted', 'загрузка фона рынка (34 альта)…'));
    const l: Breadth & { coinDD: number | null } = this.result.last;
    const crash = (l.b20 ?? 0) >= DEFAULTS.mkt2;
    const panic = (l.b10 ?? 0) >= DEFAULTS.mkt1;
    const state = el('div', `cap-state ${crash ? 'crash' : panic ? 'panic' : 'calm'}`,
      l.b10 === null ? 'рынок: нет данных' : crash ? 'КАПИТУЛЯЦИЯ РЫНКА' : panic ? 'ПАНИКА (фильтр 1 включён)' : 'рынок спокоен');
    p.append(state);
    const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x)}%`);
    const rows: [string, string][] = [
      ['альтов −10%+', `${pct(l.b10)} (нужно ${DEFAULTS.mkt1}%)`],
      ['альтов −20%+', `${pct(l.b20)} (нужно ${DEFAULTS.mkt2}%)`],
      ['эта монета', l.coinDD === null ? '—' : `${l.coinDD.toFixed(1)}% от 24ч-макс`],
      ['в корзине', `${l.n} из 34 альтов`],
    ];
    if (this.funding !== null) rows.push(['фандинг', `${(this.funding * 100).toFixed(4)}%${this.funding < FUNDING_FLOOR ? ' — ниже −0,03%, вход не брать' : ''}`]);
    const dl = el('dl', 'cap-rows');
    for (const [k, v] of rows) dl.append(el('dt', undefined, k), el('dd', undefined, v));
    p.append(dl);
    if (this.tf !== '1h') p.append(el('div', 'ta-muted ta-note', 'Индикатор проверен на 1h'));
  }
}

/** Limits, entries with target and stop, market capitulation shading and labels. */
class CapPrimitive implements ISeriesPrimitive<Time> {
  private update: (() => void) | null = null;
  private readonly view: IPrimitivePaneView = {
    zOrder: () => 'top',
    renderer: (): IPrimitivePaneRenderer => ({ draw: (target) => this.draw(target) }),
  };

  constructor(private readonly layer: CapLayer) {}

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
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.save();
      ctx.font = "11px system-ui, -apple-system, 'Segoe UI', sans-serif";
      const half = L.barWidth() / 2;
      // Market capitulation background.
      ctx.fillStyle = 'rgba(239,83,80,0.13)';
      for (const [a, b] of r.panicBars) {
        const xa = L.x(a);
        const xb = L.x(b);
        if (xa === null || xb === null) continue;
        ctx.fillRect(xa - half, 0, xb - xa + 2 * half, mediaSize.height);
      }
      const line = (from: number, to: number, price: number, color: string, dashed: boolean) => hline(ctx, L, from, to, price, color, dashed ? [6, 4] : [], 2);
      const box = (x: number, y: number, lines: string[], bg: string, fg: string, below: boolean) => tag(ctx, x, y, lines, bg, fg, below);
      for (const lim of r.limits) {
        const c = lim.panic ? LIME : GREY;
        const s = line(lim.from, lim.to, lim.price, c, true);
        if (s) {
          ctx.fillStyle = c;
          ctx.textBaseline = 'bottom';
          const b10 = lim.b10 === null ? '—' : `${Math.round(lim.b10)}%`;
          ctx.fillText(`${lim.panic ? 'лимитка капитуляции' : 'лимитка (рынок спокоен)'} −${DEFAULTS.capPct}% · рынок ${b10} альтов −10%`, s.xa + 4, s.y - 3);
        }
      }
      for (const e of r.entries) {
        line(e.index, e.to, e.tp, TEAL, true);
        line(e.index, e.to, e.sl, RED, true);
        const x = L.x(e.index);
        const y = L.y(e.price);
        if (x === null || y === null) continue;
        if (e.panic) box(x, y, ['ЛОНГ КАПИТУЛЯЦИЯ', `цель +${DEFAULTS.tpPct}% / стоп −${DEFAULTS.slPct}% / до ${DEFAULTS.holdH}ч`], LIME, '#0b0e11', true);
        else box(x, y, ['лонг без паники рынка'], GREY, '#0b0e11', true);
      }
      for (const m of r.marketLongs) {
        line(m.index, m.to, m.price, AQUA, false);
        const x = L.x(m.index);
        const y = L.y(L.closed[m.index]?.low ?? m.price);
        if (x !== null && y !== null) {
          box(x, y, ['ЛОНГ: КАПИТУЛЯЦИЯ РЫНКА', `монета ${m.dd.toFixed(1)}% от 24ч-макс`, `держать ${DEFAULTS.hold2}ч, без плеча`], AQUA, '#0b0e11', true);
        }
      }
      for (const ev of r.marketEvents) {
        const x = L.x(ev.index);
        const y = L.y(L.closed[ev.index]?.high ?? 0);
        if (x !== null && y !== null) box(x, y, ['КАПИТУЛЯЦИЯ РЫНКА', `${Math.round(ev.b20)}% альтов −20%+`], RED, '#ffffff', false);
      }
      ctx.restore();
    });
  }
}
