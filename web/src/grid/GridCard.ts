import type { Candle, ScreenerRow, ServerMsg, SetupItem } from '@sm/shared';
import { fetchCandles } from '../api.ts';
import { fmtCompact, fmtPct } from '../ui/screenerRows.ts';
import { GRID_TFS, type GridTf } from './gridOrder.ts';
import { MiniChart } from './MiniChart.ts';

export interface GridCardHandlers {
  onExpand(symbol: string, tf: GridTf): void;
  /** The card switched its own timeframe (the subscription set must follow). */
  onTfChange(card: GridCard): void;
}

/** One grid card: title, own timeframe buttons, expand button, 24h figures and a live mini chart. */
export class GridCard {
  readonly el: HTMLElement;
  readonly symbol: string;
  tf: GridTf;
  /** History was requested for the current timeframe. */
  loaded = false;
  private readonly stats: HTMLElement;
  private readonly badge: HTMLElement;
  private readonly state: HTMLElement;
  private readonly tfButtons = new Map<GridTf, HTMLButtonElement>();
  private readonly chart: MiniChart;
  /** Bumped on each load: a response for an older request is dropped. */
  private seq = 0;
  private ready = false;

  constructor(row: ScreenerRow, tf: GridTf, private readonly handlers: GridCardHandlers) {
    this.symbol = row.symbol;
    this.tf = tf;
    this.el = document.createElement('div');
    this.el.className = 'grid-card';
    this.el.dataset.symbol = row.symbol;

    const head = document.createElement('div');
    head.className = 'grid-card-head';
    const name = document.createElement('span');
    name.className = 'grid-card-name';
    name.textContent = row.symbol.replace(/USDT$/, '');
    const tfs = document.createElement('div');
    tfs.className = 'grid-card-tfs';
    for (const t of GRID_TFS) {
      const b = document.createElement('button');
      b.textContent = t;
      b.addEventListener('click', () => {
        if (t === this.tf) return;
        this.setTf(t);
        this.handlers.onTfChange(this);
      });
      this.tfButtons.set(t, b);
      tfs.append(b);
    }
    const expand = document.createElement('button');
    expand.className = 'grid-card-expand';
    expand.textContent = '⤢';
    expand.title = 'Увеличить';
    expand.addEventListener('click', () => this.handlers.onExpand(this.symbol, this.tf));
    this.badge = document.createElement('span');
    this.badge.className = 'grid-card-setups';
    head.append(name, this.badge, tfs, expand);

    const chartEl = document.createElement('div');
    chartEl.className = 'grid-card-chart';
    this.stats = document.createElement('div');
    this.stats.className = 'grid-card-stats';
    this.state = document.createElement('div');
    this.state.className = 'grid-card-state';
    chartEl.append(this.stats, this.state);
    this.el.append(head, chartEl);

    this.chart = new MiniChart(chartEl);
    this.markTf();
    this.setRow(row);
    this.setState('загрузка…');
  }

  /** Breakout setup badges (`Пробой ↑`/`↓`, `✓` once triggered); empty hides them. */
  setSetups(items: readonly SetupItem[]): void {
    this.badge.replaceChildren(...items.map((s) => {
      const b = document.createElement('span');
      b.className = `grid-card-setup ${s.dir}`;
      b.textContent = `Пробой ${s.dir === 'up' ? '↑' : '↓'}${s.status === 'triggered' ? ' ✓' : ''}`;
      b.title = s.status === 'triggered' ? 'Сетап «Пробой» сработал' : 'Сетап «Пробой»: ждёт входа';
      return b;
    }));
  }

  /** Refreshes the 24h figures. */
  setRow(row: ScreenerRow): void {
    const lines: [string, string, string?][] = [
      ['Объём', fmtCompact(row.quoteVolume)],
      ['Изм', fmtPct(row.changePct), row.changePct >= 0 ? 'up' : 'down'],
      ['Вол', fmtPct(row.volatilityPct, false)],
      ['Сд', fmtCompact(row.trades)],
    ];
    this.stats.replaceChildren(...lines.map(([label, value, cls]) => {
      const div = document.createElement('div');
      const v = document.createElement('b');
      v.textContent = value;
      if (cls) v.className = cls;
      div.append(`${label} `, v);
      return div;
    }));
  }

  /**
   * Switches the timeframe. The chart waits for `load()`, which the grid calls once the new pair is
   * in the streamed set; any request in flight for the old timeframe is dropped.
   */
  setTf(tf: GridTf): void {
    if (tf === this.tf) return;
    this.tf = tf;
    this.markTf();
    this.seq++;
    this.loaded = false;
    this.ready = false;
    this.setState('загрузка…');
  }

  /** Fetches the history of the current timeframe; an answer for an older request is ignored. */
  async load(): Promise<void> {
    this.loaded = true;
    const seq = ++this.seq;
    this.ready = false;
    this.setState('загрузка…');
    let candles: Candle[];
    try {
      candles = await fetchCandles(this.symbol, this.tf);
    } catch {
      if (seq === this.seq) this.setState('ошибка загрузки', true);
      return;
    }
    if (seq !== this.seq) return;
    this.chart.setData(candles);
    this.ready = true;
    this.setState('');
  }

  onBar(msg: Extract<ServerMsg, { type: 'bar' }>): void {
    if (this.ready && msg.symbol === this.symbol && msg.tf === this.tf) this.chart.update(msg.candle);
  }

  destroy(): void {
    this.seq++;
    this.chart.destroy();
    this.el.remove();
  }

  private markTf(): void {
    for (const [t, b] of this.tfButtons) b.classList.toggle('active', t === this.tf);
  }

  private setState(text: string, retry = false): void {
    this.state.replaceChildren();
    this.state.hidden = !text;
    if (!text) return;
    this.state.append(text);
    if (retry) {
      const b = document.createElement('button');
      b.textContent = 'повторить';
      b.addEventListener('click', () => void this.load());
      this.state.append(' · ', b);
    }
  }
}
