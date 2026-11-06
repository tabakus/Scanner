import type { ConnStatus, MiniPair, ScreenerRow, ServerMsg, SetupItem, Timeframe } from '@sm/shared';
import { GridCard } from './GridCard.ts';
import { GRID_SORTS, GRID_TFS, sortForGrid, type GridSort, type GridTf } from './gridOrder.ts';
import { MiniSubscriptions } from './miniSubscriptions.ts';

const VIEW_KEY = 'sm.grid';

const STATUS_TEXT: Record<ConnStatus | 'server_down', string> = {
  online: 'онлайн',
  reconnecting: 'переподключение',
  binance_down: 'Binance недоступен',
  rate_limited: 'лимит API',
  server_down: 'сервер недоступен',
};

export interface GridViewDeps {
  send(pairs: MiniPair[]): void;
  onExpand(symbol: string, tf: GridTf): void;
  /** Asks the server to scan every listed coin for setups on the common timeframe. */
  sendScan(tf: GridTf, tol: number, stop: number): void;
}

function loadView(): { sort: GridSort; tf: GridTf } {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}');
    return {
      sort: GRID_SORTS.some((s) => s.id === v.sort) ? v.sort : 'volume',
      tf: (GRID_TFS as readonly string[]).includes(v.tf) ? v.tf : '5m',
    };
  } catch {
    return { sort: 'volume', tf: '5m' };
  }
}

/**
 * The grid screen: sort and timeframe bar, one card per coin of the list in sorted order. Cards are
 * kept by symbol and only moved when the order changes; a card loads its history the first time it
 * comes near the screen and streams while it is in the subscription set.
 */
export class GridView {
  private readonly cards = new Map<string, GridCard>();
  private readonly visible = new Set<string>();
  private readonly subs: MiniSubscriptions;
  private readonly observer: IntersectionObserver;
  private readonly scroll: HTMLElement;
  private readonly cells: HTMLElement;
  private readonly sortButtons = new Map<GridSort, HTMLButtonElement>();
  private readonly tfButtons = new Map<GridTf, HTMLButtonElement>();
  private readonly count: HTMLElement;
  private readonly status: HTMLElement;
  private readonly empty: HTMLElement;
  private rows: ScreenerRow[] = [];
  /** Breakout setups by symbol, for the timeframe in `setupsTf`. */
  private setups = new Map<string, SetupItem[]>();
  private setupsTf: Timeframe | null = null;
  private scanTol = 0.05;
  private scanStop = 0.2;
  private sort: GridSort;
  private tf: GridTf;
  private shown = true;
  private scrollTop = 0;

  constructor(private readonly el: HTMLElement, private readonly deps: GridViewDeps) {
    ({ sort: this.sort, tf: this.tf } = loadView());
    // A card loads its history when its pair enters the streamed set, after that set went out: the server
    // then fetches once (the history request joins the subscription's load), and a card that was out of
    // the set (scrolled away > 60 s, chart screen, new timeframe) gets fresh history without gaps.
    this.subs = new MiniSubscriptions((pairs) => this.deps.send(pairs), {
      onEnter: (pairs) => {
        for (const p of pairs) {
          const card = this.cards.get(p.symbol);
          if (card && card.tf === p.tf) void card.load();
        }
      },
    });

    const bar = document.createElement('div');
    bar.className = 'grid-bar';
    const sorts = document.createElement('div');
    sorts.className = 'group';
    for (const s of GRID_SORTS) {
      const b = document.createElement('button');
      b.textContent = s.label;
      b.addEventListener('click', () => this.setSort(s.id));
      this.sortButtons.set(s.id, b);
      sorts.append(b);
    }
    const tfs = document.createElement('div');
    tfs.className = 'group';
    for (const t of GRID_TFS) {
      const b = document.createElement('button');
      b.textContent = t;
      b.addEventListener('click', () => this.setTf(t));
      this.tfButtons.set(t, b);
      tfs.append(b);
    }
    this.count = document.createElement('span');
    this.count.className = 'count';
    this.status = document.createElement('span');
    this.status.className = 'status';
    bar.append(sorts, tfs, this.count, this.status);

    this.scroll = document.createElement('div');
    this.scroll.className = 'grid-scroll';
    this.cells = document.createElement('div');
    this.cells.className = 'grid-cells';
    this.empty = document.createElement('div');
    this.empty.className = 'grid-empty';
    this.empty.textContent = 'загрузка списка…';
    this.scroll.append(this.cells, this.empty);
    el.replaceChildren(bar, this.scroll);

    // A card one screen below the view already counts as visible, so it loads before it scrolls in.
    this.observer = new IntersectionObserver((entries) => this.onIntersect(entries), {
      root: this.scroll,
      rootMargin: '0px 0px 100% 0px',
    });
    this.markBar();
  }

  setRows(rows: ScreenerRow[]): void {
    this.rows = rows;
    const present = new Set(rows.map((r) => r.symbol));
    for (const [symbol, card] of this.cards) {
      if (present.has(symbol)) continue;
      this.observer.unobserve(card.el);
      this.subs.remove(symbol);
      this.visible.delete(symbol);
      card.destroy();
      this.cards.delete(symbol);
    }
    for (const r of rows) {
      const card = this.cards.get(r.symbol);
      if (card) card.setRow(r);
      else this.addCard(r);
    }
    this.reorder();
    this.count.textContent = `Монет ${rows.length}`;
    this.empty.hidden = rows.length > 0;
  }

  onBar(msg: Extract<ServerMsg, { type: 'bar' }>): void {
    this.cards.get(msg.symbol)?.onBar(msg);
  }

  /** The server repaired the history of a pair: reload that card. */
  onReset(symbol: string, tf: Timeframe): void {
    const card = this.cards.get(symbol);
    if (card && card.tf === tf && card.loaded) void card.load();
  }

  /** Tolerance and stop for the setup scan (and the first scan request). */
  setScanSettings(tol: number, stop: number): void {
    this.scanTol = tol;
    this.scanStop = stop;
    this.deps.sendScan(this.tf, tol, stop);
  }

  /** Setups of the listed coins from the server scanner. */
  onSetups(msg: Extract<ServerMsg, { type: 'setups' }>): void {
    this.setupsTf = msg.tf;
    this.setups = new Map();
    for (const it of msg.items) this.setups.set(it.symbol, [...(this.setups.get(it.symbol) ?? []), it]);
    this.applySetups();
  }

  /** Badges on cards that show the scanned timeframe; re-sorts when sorting by setups. */
  private applySetups(): void {
    for (const card of this.cards.values()) this.badgeOf(card);
    if (this.sort === 'setups') this.reorder();
  }

  private badgeOf(card: GridCard): void {
    card.setSetups(card.tf === this.setupsTf ? this.setups.get(card.symbol) ?? [] : []);
  }

  setStatus(s: ConnStatus | 'server_down'): void {
    this.status.textContent = STATUS_TEXT[s];
    this.status.dataset.level = s === 'online' ? 'ok' : s === 'reconnecting' ? 'warn' : 'bad';
  }

  show(): void {
    this.shown = true;
    this.el.hidden = false;
    this.scroll.scrollTop = this.scrollTop;
    for (const symbol of this.visible) this.track(symbol, true);
  }

  hide(): void {
    this.scrollTop = this.scroll.scrollTop;
    this.shown = false;
    this.el.hidden = true;
    this.subs.clear();
  }

  /** After a reconnect: bars may have been missed, reload what is on screen. */
  reloadVisible(): void {
    for (const symbol of this.visible) {
      const card = this.cards.get(symbol);
      if (card?.loaded) void card.load();
    }
  }

  private addCard(row: ScreenerRow): void {
    const card = new GridCard(row, this.tf, {
      onExpand: (symbol, tf) => this.deps.onExpand(symbol, tf),
      onTfChange: (c) => {
        this.track(c.symbol, this.visible.has(c.symbol));
        this.badgeOf(c);
      },
    });
    this.cards.set(row.symbol, card);
    this.badgeOf(card);
    this.cells.append(card.el);
    this.observer.observe(card.el);
  }

  /** Moves card elements into the sorted order; elements already in place are not touched. */
  private reorder(): void {
    const withSetup = new Set(this.setupsTf === this.tf ? this.setups.keys() : []);
    const order = sortForGrid(this.rows, this.sort, withSetup);
    let prev: Element | null = null;
    for (const r of order) {
      const el = this.cards.get(r.symbol)?.el;
      if (!el) continue;
      const want: Element | null = prev ? prev.nextElementSibling : this.cells.firstElementChild;
      if (want !== el) this.cells.insertBefore(el, want);
      prev = el;
    }
  }

  private onIntersect(entries: IntersectionObserverEntry[]): void {
    for (const e of entries) {
      const symbol = (e.target as HTMLElement).dataset.symbol;
      if (!symbol) continue;
      if (e.isIntersecting) this.visible.add(symbol);
      else this.visible.delete(symbol);
      if (this.shown) this.track(symbol, e.isIntersecting);
    }
  }

  /** Puts a card in or out of the subscription set (history loads when it enters, see the constructor). */
  private track(symbol: string, visible: boolean): void {
    const card = this.cards.get(symbol);
    if (!card) return;
    this.subs.setVisible(symbol, { symbol, tf: card.tf }, visible);
  }

  private setSort(sort: GridSort): void {
    this.sort = sort;
    this.save();
    this.markBar();
    this.reorder();
    this.scroll.scrollTop = 0;
  }

  /** The common timeframe: every card switches to it. */
  private setTf(tf: GridTf): void {
    this.tf = tf;
    this.save();
    this.markBar();
    for (const card of this.cards.values()) {
      card.setTf(tf);
      if (this.shown) this.track(card.symbol, this.visible.has(card.symbol));
    }
    this.deps.sendScan(tf, this.scanTol, this.scanStop);
    this.applySetups();
  }

  private markBar(): void {
    for (const [id, b] of this.sortButtons) b.classList.toggle('active', id === this.sort);
    for (const [id, b] of this.tfButtons) b.classList.toggle('active', id === this.tf);
  }

  private save(): void {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ sort: this.sort, tf: this.tf }));
    } catch {
      /* storage unavailable */
    }
  }
}
