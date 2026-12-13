import type { BookTrade } from '@sm/shared';
import { bigThreshold, buildLadder, centerPrice, decimalsOf, formatUsd, stepOf, type BookSides } from './ladder.ts';

const ENABLED_KEY = 'sm.book';
const STEP_KEY = 'sm.book.step';
const MULTS = [1, 2, 3, 4, 5, 10, 20, 30, 40, 50, 100] as const;
const ROW_H = 16;
const TAPE_LEN = 120;
const LATE_MS = 10_000;
const UP = '#26a69a';
const DOWN = '#ef5350';
const MUTED = '#848e9c';
const TEXT = '#eaecef';
const ACCENT = '#f0b90b';
const FONT = "11px system-ui, -apple-system, 'Segoe UI', sans-serif";

export interface BookPanelDeps {
  /** The panel was switched on or off. */
  onToggle(enabled: boolean): void;
}

/**
 * «Стакан» button and the panel right of the big chart: a CScalp-like price ladder of the Binance futures book
 * (asks red above, bids green below, dollars per row, densities brighter) and a trade tape beside it. View only.
 */
export class BookPanel {
  readonly toggleButton: HTMLButtonElement;
  private readonly root: HTMLElement;
  private readonly ladderCanvas: HTMLCanvasElement;
  private readonly tapeCanvas: HTMLCanvasElement;
  private readonly statusEl: HTMLElement;
  private readonly stepButtons = new Map<number, HTMLButtonElement>();
  private readonly centerButton: HTMLButtonElement;

  private on = load(ENABLED_KEY) === '1';
  private symbol = '';
  private book: BookSides | null = null;
  private tick = 0;
  private tape: BookTrade[] = [];
  private lastPrice: number | null = null;
  private mult = 1;
  /** null = the ladder follows the price; otherwise the centre the user scrolled to. */
  private fixedCenter: number | null = null;
  private frame = 0;
  /** No book after LATE_MS: the loading text turns into a warning. */
  private late = false;
  private lateTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: HTMLElement, private readonly deps: BookPanelDeps) {
    this.toggleButton = document.createElement('button');
    this.toggleButton.type = 'button';
    this.toggleButton.className = 'book-toggle';
    this.toggleButton.textContent = 'Стакан';
    this.toggleButton.title = 'Стакан и лента сделок Binance (только просмотр)';
    this.toggleButton.addEventListener('click', () => this.setEnabled(!this.on));

    this.root = document.createElement('aside');
    this.root.className = 'book-panel';
    this.root.setAttribute('aria-label', 'Стакан Binance');

    const head = document.createElement('div');
    head.className = 'book-head';
    const steps = document.createElement('div');
    steps.className = 'book-steps';
    steps.setAttribute('role', 'group');
    steps.setAttribute('aria-label', 'Шаг цены в тиках');
    for (const m of MULTS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = `×${m}`;
      b.title = `Шаг цены: ${m} тик${m === 1 ? '' : m < 5 ? 'а' : 'ов'}`;
      b.addEventListener('click', () => this.setMult(m));
      this.stepButtons.set(m, b);
      steps.append(b);
    }
    this.centerButton = document.createElement('button');
    this.centerButton.type = 'button';
    this.centerButton.className = 'book-center';
    this.centerButton.textContent = '⊙';
    this.centerButton.title = 'Вернуть к текущей цене';
    this.centerButton.setAttribute('aria-label', 'Вернуть стакан к текущей цене');
    this.centerButton.addEventListener('click', () => this.follow());
    head.append(steps, this.centerButton);

    const body = document.createElement('div');
    body.className = 'book-body';
    this.ladderCanvas = document.createElement('canvas');
    this.ladderCanvas.className = 'book-ladder';
    this.ladderCanvas.setAttribute('aria-hidden', 'true');
    this.tapeCanvas = document.createElement('canvas');
    this.tapeCanvas.className = 'book-tape';
    this.tapeCanvas.setAttribute('aria-hidden', 'true');
    this.statusEl = document.createElement('div');
    this.statusEl.className = 'book-status';
    this.statusEl.setAttribute('role', 'status');
    body.append(this.ladderCanvas, this.tapeCanvas, this.statusEl);
    this.root.append(head, body);
    host.append(this.root);

    this.ladderCanvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    this.ladderCanvas.addEventListener('dblclick', () => this.follow());
    new ResizeObserver(() => this.redraw()).observe(body);
    this.render();
  }

  get enabled(): boolean {
    return this.on;
  }

  /** The book on screen with its tick, or null while loading or switched off. */
  get current(): { book: BookSides; tick: number } | null {
    return this.on && this.ready ? { book: this.book!, tick: this.tick } : null;
  }

  /** The coin on the big chart: old data is dropped until the server sends the new book. */
  setSymbol(symbol: string): void {
    if (symbol === this.symbol) return;
    this.symbol = symbol;
    this.book = null;
    this.tick = 0;
    this.tape = [];
    this.lastPrice = null;
    this.fixedCenter = null;
    const saved = loadSteps()[symbol];
    clearTimeout(this.lateTimer);
    this.late = false;
    if (symbol) {
      this.lateTimer = setTimeout(() => {
        this.late = true;
        this.render();
      }, LATE_MS);
    }
    this.mult = (MULTS as readonly number[]).includes(saved as number) ? (saved as number) : 1;
    this.render();
  }

  onBook(msg: { symbol: string; tick: number; bids: [number, number][]; asks: [number, number][] }): void {
    if (msg.symbol !== this.symbol) return;
    const wasReady = this.ready;
    this.book = { bids: msg.bids, asks: msg.asks };
    if (msg.tick > 0) this.tick = msg.tick;
    // The tick may come a few messages after the first book; the loading text goes once both are here.
    if (this.ready !== wasReady) this.render();
    else this.redraw();
  }

  onTrades(msg: { symbol: string; trades: BookTrade[] }): void {
    if (msg.symbol !== this.symbol || !msg.trades.length) return;
    this.tape = [...msg.trades.slice().reverse(), ...this.tape].slice(0, TAPE_LEN);
    this.lastPrice = msg.trades.at(-1)!.p;
    this.redraw();
  }

  private setEnabled(on: boolean): void {
    this.on = on;
    save(ENABLED_KEY, on ? '1' : '0');
    if (!on) this.setSymbol('');
    this.render();
    this.deps.onToggle(on);
  }

  private setMult(m: number): void {
    this.mult = m;
    this.fixedCenter = null;
    const steps = loadSteps();
    steps[this.symbol] = m;
    save(STEP_KEY, JSON.stringify(steps));
    this.render();
  }

  private follow(): void {
    this.fixedCenter = null;
    this.render();
  }

  /** A book and its tick are here: the ladder can be drawn. */
  private get ready(): boolean {
    return !!this.book && this.tick > 0;
  }

  private get step(): number {
    return this.tick > 0 ? stepOf(this.tick, this.mult) : 0;
  }

  private onWheel(e: WheelEvent): void {
    const step = this.step;
    if (!this.book || !step) return;
    e.preventDefault();
    const center = this.fixedCenter ?? centerPrice(this.book, step);
    if (center === null) return;
    const rows = Math.max(1, Math.round(Math.abs(e.deltaY) / 40)) * 3 * Math.sign(e.deltaY);
    this.fixedCenter = Number((center - rows * step).toFixed(decimalsOf(step)));
    this.render();
  }

  /** Buttons and status text, then the canvases. */
  private render(): void {
    this.toggleButton.classList.toggle('active', this.on);
    this.toggleButton.setAttribute('aria-pressed', String(this.on));
    this.root.hidden = !this.on;
    for (const [m, b] of this.stepButtons) {
      b.classList.toggle('active', m === this.mult);
      b.setAttribute('aria-pressed', String(m === this.mult));
    }
    this.centerButton.classList.toggle('active', this.fixedCenter !== null);
    const empty = !this.ready;
    this.statusEl.hidden = !empty;
    const coin = this.symbol.replace(/USDT$/, '');
    this.statusEl.textContent = !empty
      ? ''
      : this.late
        ? `Стакан ${coin} пока не пришёл от Binance. Проверьте соединение: панель обновится сама.`
        : `Загрузка стакана ${coin}…`;
    this.root.setAttribute('aria-busy', String(empty));
    this.redraw();
  }

  private redraw(): void {
    if (this.frame || !this.on) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.drawLadder();
      this.drawTape();
    });
  }

  private drawLadder(): void {
    const ctx = fit(this.ladderCanvas);
    if (!ctx) return;
    const { width: w, height: h } = this.ladderCanvas.getBoundingClientRect();
    ctx.clearRect(0, 0, w, h);
    const step = this.step;
    if (!this.book || !step) return;
    const center = this.fixedCenter ?? centerPrice(this.book, step);
    if (center === null) return;
    const n = Math.max(1, Math.floor(h / ROW_H));
    const rows = buildLadder(this.book, step, center, n);
    const values = rows.map((r) => r.ask + r.bid);
    const big = bigThreshold(values);
    const max = Math.max(...values, 1);
    const digits = decimalsOf(step);
    const bestBid = this.book.bids[0]?.[0] ?? -Infinity;
    const bestAsk = this.book.asks[0]?.[0] ?? Infinity;
    const priceW = 64;
    ctx.font = FONT;
    ctx.textBaseline = 'middle';
    rows.forEach((r, i) => {
      const y = i * ROW_H;
      const usd = r.ask || r.bid;
      const isAsk = r.ask > 0 || (r.bid === 0 && r.price > bestBid);
      const color = isAsk ? DOWN : UP;
      if (usd > 0) {
        const isBig = usd >= big;
        ctx.fillStyle = rgba(color, isBig ? 0.55 : 0.2);
        ctx.fillRect(priceW, y + 1, Math.max(2, ((w - priceW) * usd) / max), ROW_H - 2);
        ctx.font = isBig ? `bold ${FONT}` : FONT;
        ctx.fillStyle = isBig ? TEXT : MUTED;
        ctx.textAlign = 'left';
        ctx.fillText(formatUsd(usd), priceW + 4, y + ROW_H / 2);
        ctx.font = FONT;
      }
      // Price column: the best bid and ask stand out; the spread rows stay dim.
      const best = Math.abs(r.price - bestBid) < step / 2 || Math.abs(r.price - bestAsk) < step / 2;
      ctx.fillStyle = best ? color : r.price > bestBid && r.price < bestAsk ? '#3a4049' : rgba(color, 0.85);
      if (best) {
        ctx.fillStyle = rgba(color, 0.18);
        ctx.fillRect(0, y, priceW - 2, ROW_H);
        ctx.fillStyle = color;
      }
      ctx.textAlign = 'right';
      ctx.fillText(r.price.toFixed(digits), priceW - 6, y + ROW_H / 2);
    });
    // The last trade's row gets a yellow frame.
    if (this.lastPrice !== null) {
      const top = rows[0]!.price;
      const i = Math.round((top - Math.floor(this.lastPrice / step + 1e-9) * step) / step);
      if (i >= 0 && i < n) {
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 1;
        ctx.strokeRect(0.5, i * ROW_H + 0.5, w - 1, ROW_H - 1);
      }
    }
  }

  private drawTape(): void {
    const ctx = fit(this.tapeCanvas);
    if (!ctx) return;
    const { width: w, height: h } = this.tapeCanvas.getBoundingClientRect();
    ctx.clearRect(0, 0, w, h);
    if (!this.tape.length) return;
    const usd = this.tape.map((t) => t.p * t.q);
    const big = bigThreshold(usd);
    const n = Math.min(this.tape.length, Math.floor(h / ROW_H));
    ctx.font = FONT;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    for (let i = 0; i < n; i++) {
      const t = this.tape[i]!;
      const y = i * ROW_H;
      const color = t.buy ? UP : DOWN;
      const isBig = usd[i]! >= big;
      if (isBig) {
        ctx.fillStyle = rgba(color, 0.3);
        ctx.fillRect(0, y + 1, w, ROW_H - 2);
      }
      ctx.font = isBig ? `bold ${FONT}` : FONT;
      ctx.fillStyle = isBig ? TEXT : color;
      ctx.fillText(formatUsd(usd[i]!) || '<1', w - 4, y + ROW_H / 2);
    }
  }
}

/** Sizes the canvas backing store to its box and device pixels; null while hidden. */
function fit(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return null;
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(width * dpr);
  const H = Math.round(height * dpr);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext('2d');
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

function loadSteps(): Record<string, number> {
  try {
    const v = JSON.parse(load(STEP_KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
