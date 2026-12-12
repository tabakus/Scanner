import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  Time,
} from 'lightweight-charts';
import type { Candle, Timeframe } from '@sm/shared';
import { tfToMs } from '@sm/shared';
import { logicalToX, mergeBar } from './bars.ts';
import {
  FIB_LEVELS,
  distToSegment,
  fibPrice,
  formatSpan,
  measure,
  indexToTime,
  loadDrawings,
  newId,
  saveDrawings,
  snapToCandle,
  timeToIndex,
  type Anchor,
  type Drawing,
  type Tool,
} from './drawings.ts';

type Target = Parameters<IPrimitivePaneRenderer['draw']>[0];

const MAGNET_KEY = 'sm.magnet';
const HIT_PX = 6;
/** The magnet pulls a point to a candle price only within this many pixels; farther away the point is free. */
const MAGNET_PX = 16;
/** Grab radius of a drawing's end point. */
const HANDLE_PX = 8;
const COLOR = '#2962ff';
const SELECTED = '#f0b90b';
const FIB_COLORS = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86'];

/** A straight ruler with tick marks, drawn in the button's text colour. */
const RULER_ICON =
  '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round">' +
  '<rect x="1.5" y="5.5" width="15" height="7" rx="1"/>' +
  '<path d="M4.5 5.5v3M7.5 5.5v2M10.5 5.5v3M13.5 5.5v2"/></svg>';

const TOOLS: { id: Tool; label: string; title: string; icon?: string }[] = [
  { id: 'cursor', label: '↖', title: 'Курсор: выделить рисунок' },
  { id: 'line', label: '╱', title: 'Линия: два клика — начало и конец' },
  { id: 'hray', label: '→', title: 'Горизонтальный луч: один клик' },
  { id: 'fib', label: 'Фибо', title: 'Сетка Фибоначчи: два клика — от точки 1 к точке 0' },
  { id: 'ruler', label: 'Линейка', icon: RULER_ICON, title: 'Линейка: два клика — изменение цены в %, свечей и время. Клик по графику или Esc убирает' },
];

/**
 * User drawings on the big chart: lines, horizontal rays and Fibonacci grids with an optional magnet to
 * candle prices. Drawings are kept per pair in the browser, anchored to time and price, so they stay in
 * place when the timeframe changes. Toolbar on the left edge of the chart.
 */
export class DrawingLayer {
  private readonly primitive: DrawingsPrimitive;
  private readonly toolButtons = new Map<Tool, HTMLButtonElement>();
  private readonly magnetButton: HTMLButtonElement;
  private readonly deleteButton: HTMLButtonElement;
  private readonly clearButton: HTMLButtonElement;
  private symbol = '';
  private tfMs = 60_000;
  private candles: Candle[] = [];
  private drawings: Drawing[] = [];
  private tool: Tool = 'cursor';
  private magnet: boolean;
  /** First point of a line or fib being drawn, and where the cursor is now. */
  private pending: Anchor | null = null;
  private hover: Anchor | null = null;
  /** Whether the hover point is stuck to a candle price (shown as a ring). */
  private hoverSnapped = false;
  private selected: string | null = null;
  /** The last measurement, shown until the next click on the chart or Esc (not saved). */
  private ruler: { a: Anchor; b: Anchor } | null = null;
  /** Ctrl held at the last click: the point is placed without the magnet. */
  private ctrl = false;
  /** A drawing being moved: a whole drawing ('body') or one of its points. */
  private drag: { id: string; part: 'a' | 'b' | 'body'; logical: number; price: number; orig: Drawing; moved: boolean } | null = null;

  constructor(
    private readonly chart: IChartApi,
    private readonly series: ISeriesApi<'Candlestick'>,
    private readonly host: HTMLElement,
  ) {
    this.magnet = loadMagnet();
    this.primitive = new DrawingsPrimitive(this);
    series.attachPrimitive(this.primitive);

    const bar = document.createElement('div');
    bar.className = 'draw-bar';
    for (const t of TOOLS) {
      const b = document.createElement('button');
      if (t.icon) {
        b.innerHTML = t.icon;
        b.setAttribute('aria-label', t.label);
      } else b.textContent = t.label;
      b.title = t.title;
      b.addEventListener('click', () => this.setTool(this.tool === t.id ? 'cursor' : t.id));
      this.toolButtons.set(t.id, b);
      bar.append(b);
    }
    this.magnetButton = document.createElement('button');
    this.magnetButton.textContent = '🧲';
    this.magnetButton.title = 'Магнит: рядом со свечой точка прилипает к её open/high/low/close, вдали ставится свободно. Ctrl — временно без магнита';
    this.magnetButton.addEventListener('click', () => this.setMagnet(!this.magnet));
    this.deleteButton = document.createElement('button');
    this.deleteButton.textContent = '✕';
    this.deleteButton.title = 'Удалить выделенный рисунок (Delete)';
    this.deleteButton.addEventListener('click', () => this.deleteSelected());
    this.clearButton = document.createElement('button');
    this.clearButton.textContent = '🗑';
    this.clearButton.title = 'Удалить все рисунки на этой паре';
    this.clearButton.addEventListener('click', () => this.clearAll());
    const sep = document.createElement('span');
    sep.className = 'sep';
    bar.append(sep, this.magnetButton, this.deleteButton, this.clearButton);
    host.append(bar);

    // Own pointer handling on the chart canvas: the chart's click event can miss the first click after a
    // toolbar button. A click is a press and release within a few pixels; a drag still pans the chart.
    let down: { x: number; y: number; t: number } | null = null;
    // Grabbing a drawing (cursor tool): the chart must not pan, so the press is taken in the capture phase.
    host.addEventListener('pointerdown', (e) => this.startDrag(e), true);
    host.addEventListener('mousedown', (e) => this.drag && e.stopPropagation(), true);
    window.addEventListener('pointermove', (e) => this.moveDrag(e));
    window.addEventListener('pointerup', () => this.endDrag());
    host.addEventListener('pointerdown', (e) => {
      down = e.button === 0 && e.target instanceof HTMLCanvasElement ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
    });
    host.addEventListener('pointerup', (e) => {
      const d = down;
      down = null;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4 || performance.now() - d.t > 800) return;
      const p = this.local(e);
      this.ctrl = e.ctrlKey;
      if (p) this.onClick(p.x, p.y);
    });
    host.addEventListener('pointermove', (e) => {
      if (this.drag) return;
      const p = this.local(e);
      if (this.tool === 'cursor') {
        const hit = p ? this.grabTest(p.x, p.y) : null;
        host.style.cursor = !hit ? '' : hit.part === 'body' ? 'move' : 'pointer';
        return;
      }
      const at = p ? this.anchorAt(p.x, p.y, e.ctrlKey) : null;
      this.hover = at?.anchor ?? null;
      this.hoverSnapped = !!at?.snapped;
      this.primitive.requestUpdate();
    });
    host.addEventListener('pointerleave', () => {
      if (this.drag) return;
      this.hover = null;
      this.primitive.requestUpdate();
    });
    document.addEventListener('keydown', (e) => this.onKey(e));
    this.markBar();
  }

  /** The pair and timeframe on screen; drawings of another pair are loaded when the pair changes. */
  setChart(symbol: string, tf: Timeframe): void {
    this.tfMs = tfToMs(tf);
    if (symbol === this.symbol) return;
    this.symbol = symbol;
    this.drawings = loadDrawings(symbol);
    this.pending = null;
    this.ruler = null;
    this.selected = null;
    this.setTool('cursor');
    this.refresh();
  }

  setCandles(candles: Candle[]): void {
    this.candles = candles;
    this.primitive.requestUpdate();
  }

  onBar(bar: Candle): void {
    this.candles = mergeBar(this.candles, bar);
  }

  // ---- state read by the renderer ----
  get items(): readonly Drawing[] {
    return this.drawings;
  }
  get selectedId(): string | null {
    return this.selected;
  }
  /** The drawing being placed, from the first point to the cursor. */
  get preview(): Drawing | null {
    if (!this.pending || !this.hover || (this.tool !== 'line' && this.tool !== 'fib')) return null;
    return { id: 'preview', kind: this.tool, a: this.pending, b: this.hover };
  }

  /** The ruler on screen: being measured (first point to cursor) or the last one. */
  get rulerShown(): { a: Anchor; b: Anchor } | null {
    if (this.tool === 'ruler' && this.pending && this.hover) return { a: this.pending, b: this.hover };
    return this.ruler;
  }

  get timeframeMs(): number {
    return this.tfMs;
  }

  /** Where the next point would go while drawing or dragging a point, and whether it sticks to a candle. */
  get marker(): { at: Anchor; snapped: boolean } | null {
    const dragging = this.drag && this.drag.part !== 'body';
    if ((this.tool === 'cursor' && !dragging) || !this.hover) return null;
    return { at: this.hover, snapped: this.hoverSnapped };
  }

  /** Screen x of a time, null when the chart is not ready. */
  x(time: number): number | null {
    const idx = timeToIndex(this.candles, time, this.tfMs);
    if (idx === null) return null;
    return logicalToX(idx, (w) => this.chart.timeScale().logicalToCoordinate(w as Logical));
  }

  y(price: number): number | null {
    return this.series.priceToCoordinate(price);
  }

  formatPrice(price: number): string {
    return this.series.priceFormatter().format(price);
  }

  // ---- interaction ----
  /** Pointer position in the candle pane, null over the price or time scale. */
  private local(e: PointerEvent): { x: number; y: number } | null {
    const r = this.host.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const w = this.chart.timeScale().width();
    const h = r.height - this.chart.timeScale().height();
    return x >= 0 && x <= w && y >= 0 && y <= h ? { x, y } : null;
  }

  /**
   * The point under (x, y). With the magnet on it sticks to the open/high/low/close of the candle under the
   * cursor when that price is within MAGNET_PX; elsewhere (or with Ctrl held) the point is free.
   */
  private anchorAt(x: number, y: number, free = false): { anchor: Anchor; snapped: boolean } | null {
    const logical = this.chart.timeScale().coordinateToLogical(x);
    const price = this.series.coordinateToPrice(y);
    if (logical === null || price === null) return null;
    if (this.magnet && !free) {
      const snap = snapToCandle(this.candles, logical, price);
      const ys = snap ? this.y(snap.price) : null;
      if (snap && ys !== null && Math.abs(ys - y) <= MAGNET_PX) return { anchor: snap, snapped: true };
    }
    const time = indexToTime(this.candles, logical, this.tfMs);
    return time === null ? null : { anchor: { time, price }, snapped: false };
  }

  /** The drawing part under (x, y): an end point of any drawing first, then a drawing's body. */
  private grabTest(px: number, py: number): { id: string; part: 'a' | 'b' | 'body' } | null {
    for (const d of [...this.drawings].reverse()) {
      const parts: ['a' | 'b', Anchor][] = d.kind === 'hray' ? [['a', d.a]] : [['a', d.a], ['b', d.b]];
      for (const [part, at] of parts) {
        const x = this.x(at.time);
        const y = this.y(at.price);
        if (x !== null && y !== null && Math.hypot(px - x, py - y) <= HANDLE_PX) return { id: d.id, part };
      }
    }
    const id = this.hitTest(px, py);
    return id ? { id, part: 'body' } : null;
  }

  private startDrag(e: PointerEvent): void {
    if (this.tool !== 'cursor' || e.button !== 0 || !(e.target instanceof HTMLCanvasElement)) return;
    const p = this.local(e);
    const hit = p ? this.grabTest(p.x, p.y) : null;
    const d = hit && this.drawings.find((x) => x.id === hit.id);
    const logical = p ? this.chart.timeScale().coordinateToLogical(p.x) : null;
    const price = p ? this.series.coordinateToPrice(p.y) : null;
    if (!hit || !d || logical === null || price === null) return;
    e.stopPropagation(); // the chart does not start panning
    e.preventDefault();
    this.drag = { id: hit.id, part: hit.part, logical, price, orig: d, moved: false };
    this.selected = hit.id;
    this.refresh();
  }

  private moveDrag(e: PointerEvent): void {
    const g = this.drag;
    if (!g) return;
    const p = this.localAny(e);
    let next: Drawing;
    if (g.part === 'body') {
      const logical = this.chart.timeScale().coordinateToLogical(p.x);
      const price = this.series.coordinateToPrice(p.y);
      if (logical === null || price === null) return;
      const shift = (a: Anchor): Anchor => {
        const idx = timeToIndex(this.candles, a.time, this.tfMs);
        const time = idx === null ? null : indexToTime(this.candles, idx + (logical - g.logical), this.tfMs);
        return { time: time ?? a.time, price: a.price + (price - g.price) };
      };
      next = g.orig.kind === 'hray' ? { ...g.orig, a: shift(g.orig.a) } : { ...g.orig, a: shift(g.orig.a), b: shift(g.orig.b) };
    } else {
      const at = this.anchorAt(p.x, p.y, e.ctrlKey);
      if (!at) return;
      this.hover = at.anchor;
      this.hoverSnapped = at.snapped;
      next = { ...g.orig, [g.part]: at.anchor } as Drawing;
    }
    g.moved = true;
    this.drawings = this.drawings.map((d) => (d.id === g.id ? next : d));
    this.primitive.requestUpdate();
  }

  private endDrag(): void {
    const g = this.drag;
    if (!g) return;
    this.drag = null;
    this.hover = null;
    if (g.moved) saveDrawings(this.symbol, this.drawings);
    this.refresh();
  }

  /** Pointer position relative to the chart, also outside the pane (a drag may leave it). */
  private localAny(e: PointerEvent): { x: number; y: number } {
    const r = this.host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onClick(px: number, py: number): void {
    if (this.tool === 'cursor') {
      this.ruler = null;
      this.selected = this.hitTest(px, py);
      this.refresh();
      return;
    }
    const hit = this.anchorAt(px, py, this.ctrl);
    if (!hit) return;
    const at = hit.anchor;
    if (this.tool === 'hray') {
      this.add({ id: newId(), kind: 'hray', a: at });
      return;
    }
    if (this.tool === 'ruler') {
      if (!this.pending) {
        this.ruler = null;
        this.pending = at;
        this.hover = at;
      } else {
        this.ruler = { a: this.pending, b: at };
        this.setTool('cursor');
      }
      this.primitive.requestUpdate();
      return;
    }
    if (!this.pending) {
      this.pending = at;
      this.hover = at;
      this.primitive.requestUpdate();
      return;
    }
    this.add({ id: newId(), kind: this.tool, a: this.pending, b: at });
  }

  private onKey(e: KeyboardEvent): void {
    if (this.host.closest('[hidden]') || (e.target instanceof HTMLElement && e.target.closest('input, textarea'))) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) {
      e.preventDefault();
      this.deleteSelected();
    } else if (e.key === 'Escape') {
      this.ruler = null;
      this.pending = null;
      this.selected = null;
      this.setTool('cursor');
      this.refresh();
    }
  }

  /** The drawing under the point (pixels), nearest first; null when nothing is within a few pixels. */
  private hitTest(px: number, py: number): string | null {
    let best: { id: string; d: number } | null = null;
    const consider = (id: string, d: number) => {
      if (d <= HIT_PX && (!best || d < best.d)) best = { id, d };
    };
    for (const d of this.drawings) {
      const xa = this.x(d.a.time);
      const ya = this.y(d.a.price);
      if (xa === null || ya === null) continue;
      if (d.kind === 'hray') {
        if (px >= xa - HIT_PX) consider(d.id, Math.abs(py - ya));
        continue;
      }
      const xb = this.x(d.b.time);
      const yb = this.y(d.b.price);
      if (xb === null || yb === null) continue;
      if (d.kind === 'line') {
        consider(d.id, distToSegment(px, py, xa, ya, xb, yb));
        continue;
      }
      const [x0, x1] = xa < xb ? [xa, xb] : [xb, xa];
      if (px < x0 - HIT_PX || px > x1 + HIT_PX) continue;
      for (const level of FIB_LEVELS) {
        const y = this.y(fibPrice(d, level));
        if (y !== null) consider(d.id, Math.abs(py - y));
      }
    }
    return (best as { id: string; d: number } | null)?.id ?? null;
  }

  private add(d: Drawing): void {
    this.drawings = [...this.drawings, d];
    this.pending = null;
    this.selected = d.id;
    saveDrawings(this.symbol, this.drawings);
    this.setTool('cursor');
    this.refresh();
  }

  private deleteSelected(): void {
    if (!this.selected) return;
    this.drawings = this.drawings.filter((d) => d.id !== this.selected);
    this.selected = null;
    saveDrawings(this.symbol, this.drawings);
    this.refresh();
  }

  private clearAll(): void {
    if (!this.drawings.length) return;
    if (!confirm(`Удалить все рисунки на ${this.symbol}?`)) return;
    this.drawings = [];
    this.selected = null;
    this.pending = null;
    saveDrawings(this.symbol, this.drawings);
    this.refresh();
  }

  private setTool(tool: Tool): void {
    this.tool = tool;
    this.pending = null;
    this.host.classList.toggle('drawing', tool !== 'cursor');
    this.markBar();
    this.primitive.requestUpdate();
  }

  private setMagnet(on: boolean): void {
    this.magnet = on;
    try {
      localStorage.setItem(MAGNET_KEY, on ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
    this.markBar();
  }

  private refresh(): void {
    this.markBar();
    this.primitive.requestUpdate();
  }

  private markBar(): void {
    for (const [id, b] of this.toolButtons) b.classList.toggle('active', id === this.tool);
    this.magnetButton.classList.toggle('active', this.magnet);
    this.deleteButton.disabled = !this.selected;
    this.clearButton.disabled = !this.drawings.length;
  }
}

function loadMagnet(): boolean {
  try {
    return localStorage.getItem(MAGNET_KEY) !== '0';
  } catch {
    return true;
  }
}

/** Draws the drawings of a layer on the candle pane. */
class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  private update: (() => void) | null = null;
  private readonly view: IPrimitivePaneView = {
    zOrder: () => 'top',
    renderer: (): IPrimitivePaneRenderer => ({ draw: (target) => this.draw(target) }),
  };

  constructor(private readonly layer: DrawingLayer) {}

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
    const layer = this.layer;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const items = [...layer.items];
      const preview = layer.preview;
      if (preview) items.push(preview);
      for (const d of items) {
        paintDrawing(ctx, layer, d, mediaSize.width, d.id === layer.selectedId, d.id === 'preview');
      }
      const r = layer.rulerShown;
      if (r) drawRuler(ctx, layer, r);
      // Where the point will go: a filled ring when it sticks to a candle price, a small circle when free.
      const m = layer.marker;
      const mx = m ? layer.x(m.at.time) : null;
      const my = m ? layer.y(m.at.price) : null;
      if (m && mx !== null && my !== null) {
        ctx.save();
        ctx.strokeStyle = m.snapped ? SELECTED : '#d1d4dc';
        ctx.lineWidth = m.snapped ? 2 : 1;
        ctx.beginPath();
        ctx.arc(mx, my, m.snapped ? 6 : 4, 0, Math.PI * 2);
        ctx.stroke();
        if (m.snapped) {
          ctx.fillStyle = SELECTED;
          ctx.beginPath();
          ctx.arc(mx, my, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.font = "11px system-ui, -apple-system, 'Segoe UI', sans-serif";
          ctx.textBaseline = 'bottom';
          ctx.fillText(layer.formatPrice(m.at.price), mx + 9, my - 4);
        }
        ctx.restore();
      }
    });
  }
}

/** Measured area from a to b with a label: change in percent and price, bars and time span. */
function drawRuler(ctx: CanvasRenderingContext2D, layer: DrawingLayer, r: { a: Anchor; b: Anchor }): void {
  const xa = layer.x(r.a.time);
  const xb = layer.x(r.b.time);
  const ya = layer.y(r.a.price);
  const yb = layer.y(r.b.price);
  if (xa === null || xb === null || ya === null || yb === null) return;
  const m = measure(r.a, r.b, layer.timeframeMs);
  const up = m.diff >= 0;
  const color = up ? '#26a69a' : '#ef5350';
  ctx.save();
  ctx.fillStyle = up ? 'rgba(38,166,154,0.15)' : 'rgba(239,83,80,0.15)';
  ctx.fillRect(Math.min(xa, xb), Math.min(ya, yb), Math.abs(xb - xa), Math.abs(yb - ya));
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  // Arrow from the first point to the second, vertical (price) and horizontal (time) guides.
  ctx.setLineDash([4, 3]);
  line(ctx, xa, ya, xb, ya);
  line(ctx, xb, ya, xb, yb);
  ctx.setLineDash([]);
  line(ctx, xa, ya, xb, yb);
  const sign = up ? '+' : '−';
  const lines = [
    `${sign}${Math.abs(m.pct).toFixed(2)}%  (${sign}${layer.formatPrice(Math.abs(m.diff))})`,
    `${m.bars} свеч., ${formatSpan(m.ms)}`,
  ];
  ctx.font = "12px system-ui, -apple-system, 'Segoe UI', sans-serif";
  const w = Math.max(...lines.map((t) => ctx.measureText(t).width)) + 12;
  const h = 36;
  const bx = (xa + xb) / 2 - w / 2;
  const by = up ? Math.min(ya, yb) - h - 6 : Math.max(ya, yb) + 6;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(bx, by, w, h, 4);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'top';
  ctx.fillText(lines[0]!, bx + 6, by + 4);
  ctx.fillText(lines[1]!, bx + 6, by + 19);
  ctx.restore();
}

/** What painting a drawing needs from a chart: screen coordinates and the price format. */
export interface DrawView {
  x(time: number): number | null;
  y(price: number): number | null;
  formatPrice(price: number): string;
}

/** Paints one drawing; `width` is where a horizontal ray ends. Shared by the chart and the grid's mini charts. */
export function paintDrawing(
  ctx: CanvasRenderingContext2D,
  view: DrawView,
  d: Drawing,
  width: number,
  sel = false,
  handles = false,
  font = 11,
): void {
  const xa = view.x(d.a.time);
  const ya = view.y(d.a.price);
  if (xa === null || ya === null) return;
  ctx.save();
  ctx.lineWidth = sel ? 2 : font < 11 ? 1 : 1.5;
  ctx.strokeStyle = sel ? SELECTED : COLOR;
  ctx.fillStyle = sel ? SELECTED : COLOR;
  ctx.font = `${font}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  if (d.kind === 'hray') {
    line(ctx, xa, ya, width, ya);
    ctx.textBaseline = 'bottom';
    ctx.fillText(view.formatPrice(d.a.price), xa + 4, ya - 2);
    if (sel) handle(ctx, xa, ya);
  } else {
    const xb = view.x(d.b.time);
    const yb = view.y(d.b.price);
    if (xb !== null && yb !== null) {
      if (d.kind === 'line') {
        line(ctx, xa, ya, xb, yb);
      } else {
        drawFib(ctx, view, d, xa, xb, sel);
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = sel ? SELECTED : 'rgba(132,142,156,0.6)';
        line(ctx, xa, ya, xb, yb);
        ctx.setLineDash([]);
      }
      if (sel || handles) {
        handle(ctx, xa, ya);
        handle(ctx, xb, yb);
      }
    }
  }
  ctx.restore();
}

function drawFib(ctx: CanvasRenderingContext2D, layer: DrawView, d: Extract<Drawing, { kind: 'fib' }>, xa: number, xb: number, sel: boolean): void {
  const [x0, x1] = xa < xb ? [xa, xb] : [xb, xa];
  ctx.textBaseline = 'bottom';
  FIB_LEVELS.forEach((level, i) => {
    const price = fibPrice(d, level);
    const y = layer.y(price);
    if (y === null) return;
    ctx.strokeStyle = sel ? SELECTED : FIB_COLORS[i]!;
    ctx.fillStyle = ctx.strokeStyle;
    line(ctx, x0, y, x1, y);
    ctx.fillText(`${level} (${layer.formatPrice(price)})`, x0 + 2, y - 2);
  });
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function handle(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#0b0e11';
  ctx.fill();
  ctx.stroke();
}
